// ============================================================
// upload-pdf — Azure Function
// Handles: POST (PDF upload, text extraction, SQL save, email)
//
// CRITICAL FIX: Use pdf-parse/lib/pdf-parse.js NOT pdf-parse
// The top-level pdf-parse tries to load test files on init
// which crashes Azure Functions. The lib path skips that.
// ============================================================

"use strict";

const sql = require("mssql");

// Safe pdf-parse import — avoids crash on cold start
let pdfParse;
try {
  pdfParse = require("pdf-parse/lib/pdf-parse.js");
} catch (e) {
  pdfParse = require("pdf-parse"); // fallback
}

// ── Database Config ──────────────────────────────────────────
const dbConfig = {
  user:     process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server:   process.env.DB_SERVER   || "jithu-server.database.windows.net",
  database: process.env.DB_NAME     || "jithusql",
  options: {
    encrypt:               true,
    trustServerCertificate: false,
    connectTimeout:        15000,
    requestTimeout:        15000
  },
  pool: { max: 10, min: 0, idleTimeoutMillis: 30000 }
};

// ── CORS Headers ──────────────────────────────────────────────
const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Content-Type": "application/json"
};

// ── Email Notification (fire-and-forget) ──────────────────────
async function trySendEmail(log, toEmail, fileName, charCount, previewText) {
  const connStr = (process.env.COMMS_CONNECTION_STRING || "").trim();
  const sender  = (process.env.COMMS_SENDER            || "").trim();

  if (!connStr || !sender) {
    log("Email skipped: COMMS_CONNECTION_STRING or COMMS_SENDER not configured");
    return;
  }

  if (!toEmail || !toEmail.includes("@") || !toEmail.includes(".")) {
    log("Email skipped: invalid address:", toEmail);
    return;
  }

  let EmailClient;
  try {
    EmailClient = require("@azure/communication-email").EmailClient;
  } catch (e) {
    log("Email skipped: @azure/communication-email not installed:", e.message);
    return;
  }

  const wordCount   = Math.round(charCount / 5);
  const readingMins = Math.max(1, Math.round(wordCount / 200));
  const preview     = (previewText || "").substring(0, 280).replace(/\s+/g, " ").trim();

  const htmlBody = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"></head>
<body style="font-family:'Segoe UI',Arial,sans-serif;background:#f0f4f8;padding:0;margin:0;">
<div style="max-width:560px;margin:36px auto;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 2px 20px rgba(0,0,0,0.09);">
  <div style="background:linear-gradient(135deg,#003999,#0078ff);padding:30px 32px 22px;">
    <div style="font-size:22px;font-weight:700;color:#fff;">Azure AI ChatBot</div>
    <div style="font-size:13px;color:rgba(255,255,255,0.75);margin-top:4px;">Your PDF has been processed</div>
  </div>
  <div style="padding:28px 32px;">
    <p style="margin:0 0 18px;font-size:15px;color:#1e293b;font-weight:500;">Great news — your document is ready!</p>
    <div style="display:flex;gap:10px;margin-bottom:20px;">
      <div style="flex:1;background:#eff6ff;border-radius:10px;padding:14px 12px;text-align:center;">
        <div style="font-size:20px;font-weight:700;color:#0078ff;">${charCount.toLocaleString()}</div>
        <div style="font-size:11px;color:#64748b;margin-top:3px;">characters</div>
      </div>
      <div style="flex:1;background:#f0fdf4;border-radius:10px;padding:14px 12px;text-align:center;">
        <div style="font-size:20px;font-weight:700;color:#16a34a;">~${wordCount.toLocaleString()}</div>
        <div style="font-size:11px;color:#64748b;margin-top:3px;">words</div>
      </div>
      <div style="flex:1;background:#fffbeb;border-radius:10px;padding:14px 12px;text-align:center;">
        <div style="font-size:20px;font-weight:700;color:#d97706;">~${readingMins}</div>
        <div style="font-size:11px;color:#64748b;margin-top:3px;">min read</div>
      </div>
    </div>
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:9px;padding:12px 16px;margin-bottom:18px;">
      <div style="font-size:11px;color:#94a3b8;margin-bottom:3px;">File uploaded</div>
      <div style="font-size:14px;color:#1e293b;font-weight:500;">&#x1F4C4; ${fileName}</div>
    </div>
    ${preview ? `<div style="margin-bottom:20px;">
      <div style="font-size:12px;font-weight:600;color:#475569;margin-bottom:7px;">Document preview</div>
      <div style="font-size:13px;color:#64748b;line-height:1.65;border-left:3px solid #0078ff;padding-left:12px;font-style:italic;">"${preview}..."</div>
    </div>` : ""}
    <div style="background:#eff6ff;border-radius:10px;padding:16px;margin-bottom:22px;">
      <div style="font-size:13px;font-weight:600;color:#0078ff;margin-bottom:9px;">Try asking the AI</div>
      <div style="font-size:13px;color:#334155;line-height:1.8;">
        &#x2022; "Summarize this document"<br/>
        &#x2022; "What are the key points?"<br/>
        &#x2022; "Explain [any topic from the document]"
      </div>
    </div>
    <div style="text-align:center;">
      <a href="${process.env.FRONTEND_URL || 'https://jithustorageblob.z7.web.core.windows.net/'}"
         style="display:inline-block;background:#0078ff;color:#fff;text-decoration:none;padding:12px 30px;border-radius:9px;font-size:14px;font-weight:600;">
        Open ChatBot &#x2192;
      </a>
    </div>
  </div>
  <div style="padding:14px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
    <div style="font-size:11px;color:#94a3b8;">Powered by Azure OpenAI GPT-4o &bull; Azure Communication Services</div>
  </div>
</div>
</body></html>`;

  const plainText = `Azure AI ChatBot — PDF Ready!\n\nFile: ${fileName}\nExtracted: ${charCount.toLocaleString()} characters (~${wordCount} words)\nPreview: ${preview}\n\nOpen: ${process.env.FRONTEND_URL || 'https://jithustorageblob.z7.web.core.windows.net/'}`;

  try {
    const client  = new EmailClient(connStr);
    const poller  = await client.beginSend({
      senderAddress: sender,
      recipients:    { to: [{ address: toEmail }] },
      content: {
        subject:   `Your PDF "${fileName}" is ready — ${charCount.toLocaleString()} chars`,
        html:      htmlBody,
        plainText: plainText
      }
    });
    const result = await poller.pollUntilDone();
    log("Email sent OK, id:", result.id);
  } catch (e) {
    log("Email send failed (upload already succeeded):", e.message);
  }
}

// ── Main Handler ──────────────────────────────────────────────
module.exports = async function (context, req) {
  // CORS preflight
  if (req.method === "OPTIONS") {
    context.res = { status: 204, headers: CORS, body: "" };
    return;
  }

  try {
    // Validate request body
    if (!req.body || !req.body.file) {
      context.res = { status: 400, headers: CORS, body: JSON.stringify({ error: "No file data received." }) };
      return;
    }

    // Decode base64
    let buffer;
    try {
      buffer = Buffer.from(req.body.file, "base64");
    } catch (e) {
      context.res = { status: 400, headers: CORS, body: JSON.stringify({ error: "Invalid base64: " + e.message }) };
      return;
    }

    // Validate PDF magic bytes
    if (!buffer.slice(0, 5).toString("ascii").startsWith("%PDF")) {
      context.res = { status: 400, headers: CORS, body: JSON.stringify({ error: "File is not a valid PDF." }) };
      return;
    }

    const fileName = ((req.body.fileName || "upload.pdf") + "").trim();
    context.log("PDF received:", buffer.length, "bytes, file:", fileName);

    // Parse PDF
    let pdfData;
    try {
      pdfData = await pdfParse(buffer);
    } catch (e) {
      context.log.error("pdf-parse error:", e.message);
      context.res = { status: 422, headers: CORS, body: JSON.stringify({ error: "Could not parse PDF: " + e.message }) };
      return;
    }

    // Validate extracted text
    let text = (pdfData.text || "").replace(/\s+/g, " ").trim();
    if (!text || text.length < 10) {
      context.res = {
        status: 422,
        headers: CORS,
        body: JSON.stringify({ error: "No readable text found. Use a text-based PDF (not a scanned image)." })
      };
      return;
    }

    const preview  = text.substring(0, 500);
    const fullText = text.length > 15000 ? text.substring(0, 15000) : text;
    context.log("Text extracted:", fullText.length, "characters");

    // Save to SQL
    const pool = await sql.connect(dbConfig);
    await pool.request()
      .input("content",  sql.NVarChar(sql.MAX), fullText)
      .input("fileName", sql.NVarChar(255),     fileName)
      .query(`
        INSERT INTO PdfData (content, fileName, uploadedAt)
        VALUES (@content, @fileName, GETUTCDATE())
      `);
    context.log("Saved to PdfData OK");

    const userEmail = ((req.body.email || "") + "").trim();

    // Return success immediately
    context.res = {
      status: 200,
      headers: CORS,
      body: JSON.stringify({
        success:   true,
        chars:     fullText.length,
        fileName:  fileName,
        emailSent: !!(userEmail && userEmail.includes("@") && process.env.COMMS_CONNECTION_STRING),
        message:   "PDF processed successfully!"
      })
    };

    // Send email AFTER response (fire-and-forget — never blocks or fails upload)
    if (userEmail) {
      setImmediate(function () {
        trySendEmail(context.log.bind(context), userEmail, fileName, fullText.length, preview)
          .catch(function (e) { context.log.warn("BG email error:", e.message); });
      });
    }

  } catch (err) {
    context.log.error("upload-pdf fatal error:", err.message);
    context.res = { status: 500, headers: CORS, body: JSON.stringify({ error: "Internal server error" }) };
  }
};
