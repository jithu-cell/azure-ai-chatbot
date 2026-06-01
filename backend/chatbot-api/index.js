// ============================================================
// chatbot-api — Azure Function
// Handles: GET (history), POST (chat)
// Auth: Azure AD JWT token OR Guest-Id header
// ============================================================

"use strict";

const sql    = require("mssql");
const axios  = require("axios");
const crypto = require("crypto");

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

let pool;
async function getPool() {
  if (!pool || !pool.connected) {
    pool = await sql.connect(dbConfig);
  }
  return pool;
}

// ── CORS Headers ──────────────────────────────────────────────
const CORS = {
  "Access-Control-Allow-Origin":  "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Guest-Id, x-ms-client-principal",
  "Content-Type": "application/json"
};

// ── Resolve User Identity ─────────────────────────────────────
function resolveUser(req) {
  // 1. Try x-ms-client-principal (App Service Easy Auth)
  try {
    const ea = req.headers["x-ms-client-principal"];
    if (ea) {
      const d  = JSON.parse(Buffer.from(ea, "base64").toString("utf-8"));
      const id = d.userId || d.userDetails;
      if (id) return { userId: id, isGuest: false };
    }
  } catch (_) {}

  // 2. Try Bearer JWT (MSAL frontend)
  try {
    const auth = (req.headers["authorization"] || "").trim();
    if (auth.startsWith("Bearer ")) {
      const parts = auth.slice(7).split(".");
      if (parts.length === 3) {
        const b64    = parts[1].replace(/-/g, "+").replace(/_/g, "/");
        const padded = b64 + "=".repeat((4 - b64.length % 4) % 4);
        const payload = JSON.parse(Buffer.from(padded, "base64").toString("utf-8"));
        const id = payload.oid || payload.sub || payload.preferred_username || payload.email;
        if (id) return { userId: id, isGuest: false };
      }
    }
  } catch (_) {}

  // 3. Guest ID header
  const guestId = (req.headers["x-guest-id"] || "").trim();
  if (guestId && guestId.length > 3) return { userId: guestId, isGuest: true };

  // 4. Fallback anonymous
  return { userId: "anon_" + crypto.randomUUID(), isGuest: true };
}

// ── Azure AI Translator ────────────────────────────────────────
const TRANSLATOR_KEY    = process.env.TRANSLATOR_KEY    || "";
const TRANSLATOR_REGION = process.env.TRANSLATOR_REGION || "global";
const TRANSLATOR_BASE   = "https://api.cognitive.microsofttranslator.com";

async function detectLanguage(text) {
  if (!TRANSLATOR_KEY) return "en";
  try {
    const res = await axios.post(
      `${TRANSLATOR_BASE}/detect?api-version=3.0`,
      [{ text: text.substring(0, 500) }],
      {
        headers: {
          "Ocp-Apim-Subscription-Key":    TRANSLATOR_KEY,
          "Ocp-Apim-Subscription-Region": TRANSLATOR_REGION,
          "Content-Type": "application/json"
        },
        timeout: 6000
      }
    );
    return (res.data[0] && res.data[0].language) ? res.data[0].language : "en";
  } catch (e) {
    return "en";
  }
}

async function translateText(text, fromLang, toLang) {
  if (!TRANSLATOR_KEY || fromLang === toLang) return text;
  try {
    const res = await axios.post(
      `${TRANSLATOR_BASE}/translate?api-version=3.0&from=${fromLang}&to=${toLang}`,
      [{ text }],
      {
        headers: {
          "Ocp-Apim-Subscription-Key":    TRANSLATOR_KEY,
          "Ocp-Apim-Subscription-Region": TRANSLATOR_REGION,
          "Content-Type": "application/json"
        },
        timeout: 6000
      }
    );
    const t = res.data[0] && res.data[0].translations && res.data[0].translations[0];
    return (t && t.text) ? t.text : text;
  } catch (e) {
    return text;
  }
}

// ── Main Handler ──────────────────────────────────────────────
module.exports = async function (context, req) {
  // CORS preflight
  if (req.method === "OPTIONS") {
    context.res = { status: 204, headers: CORS, body: "" };
    return;
  }

  const { userId, isGuest } = resolveUser(req);
  context.log("userId:", userId.substring(0, 20), "isGuest:", isGuest);

  try {
    const conn = await getPool();

    // ── GET: Chat History ────────────────────────────────────
    if (req.method === "GET") {
      const sessionId = req.query.sessionId;

      if (sessionId) {
        // Return messages for a specific session
        const r = await conn.request()
          .input("sid", sql.NVarChar(100), sessionId)
          .input("uid", sql.NVarChar(200), userId)
          .query(`
            SELECT userMessage, botResponse, createdAt
            FROM ChatHistory
            WHERE sessionId = @sid AND userId = @uid
            ORDER BY id ASC
          `);
        context.res = { status: 200, headers: CORS, body: JSON.stringify(r.recordset) };
        return;
      }

      // Return list of sessions
      const r = await conn.request()
        .input("uid", sql.NVarChar(200), userId)
        .query(`
          SELECT
            sessionId,
            (SELECT TOP 1 userMessage
               FROM ChatHistory c2
              WHERE c2.sessionId = ChatHistory.sessionId
                AND c2.userId = @uid
              ORDER BY id ASC) AS title,
            MAX(createdAt) AS lastAt
          FROM ChatHistory
          WHERE userId = @uid
          GROUP BY sessionId
          ORDER BY MAX(id) DESC
        `);
      context.res = { status: 200, headers: CORS, body: JSON.stringify(r.recordset) };
      return;
    }

    // ── POST: Send Message ───────────────────────────────────
    if (req.method === "POST") {
      const userMessage = ((req.body && req.body.message) || "").trim();
      if (!userMessage) {
        context.res = { status: 400, headers: CORS, body: JSON.stringify({ error: "message required" }) };
        return;
      }

      const sessionId    = ((req.body && req.body.sessionId) || "").trim() || crypto.randomUUID();
      const detectedLang = await detectLanguage(userMessage);
      context.log("Detected language:", detectedLang);

      const englishMessage = await translateText(userMessage, detectedLang, "en");

      // Fetch PDF context if uploaded
      let contextText = "";
      try {
        const pr = await conn.request()
          .query("SELECT TOP 1 content FROM PdfData ORDER BY id DESC");
        if (pr.recordset.length > 0) contextText = pr.recordset[0].content || "";
      } catch (_) {}

      const systemContent = contextText
        ? "You are a helpful AI assistant. Answer using this document when relevant:\n\n" + contextText.substring(0, 8000)
        : "You are a helpful AI assistant. Answer clearly and concisely.";

      // Call Azure OpenAI
      const endpoint   = process.env.OPENAI_ENDPOINT   || "https://jithu-ai.openai.azure.com/";
      const apiKey     = process.env.OPENAI_API_KEY     || "";
      const deployment = process.env.OPENAI_DEPLOYMENT  || "chat-model";
      const openAiUrl  = `${endpoint}openai/deployments/${deployment}/chat/completions?api-version=2024-02-15-preview`;

      let botReply = "Sorry, I could not get a response. Please try again.";
      try {
        const aiRes = await axios.post(
          openAiUrl,
          {
            messages: [
              { role: "system", content: systemContent },
              { role: "user",   content: englishMessage }
            ],
            max_tokens:  500,
            temperature: 0.7
          },
          {
            headers: { "Content-Type": "application/json", "api-key": apiKey },
            timeout: 25000
          }
        );
        const choice = aiRes.data.choices &&
                       aiRes.data.choices[0] &&
                       aiRes.data.choices[0].message &&
                       aiRes.data.choices[0].message.content;
        if (choice) botReply = choice.trim();
      } catch (aiErr) {
        context.log.error("OpenAI error:", JSON.stringify((aiErr.response && aiErr.response.data) || aiErr.message));
      }

      // Translate reply back to user's language
      const translatedReply = await translateText(botReply, "en", detectedLang);

      // Save to database
      await conn.request()
        .input("userMessage",  sql.NVarChar(2000), userMessage)
        .input("botResponse",  sql.NVarChar(4000), translatedReply)
        .input("sessionId",    sql.NVarChar(100),  sessionId)
        .input("userId",       sql.NVarChar(200),  userId)
        .query(`
          INSERT INTO ChatHistory (userMessage, botResponse, sessionId, userId, createdAt)
          VALUES (@userMessage, @botResponse, @sessionId, @userId, GETUTCDATE())
        `);

      context.res = {
        status: 200,
        headers: CORS,
        body: JSON.stringify({ reply: translatedReply, sessionId, detectedLang })
      };
      return;
    }

    context.res = { status: 405, headers: CORS, body: JSON.stringify({ error: "Method not allowed" }) };

  } catch (err) {
    context.log.error("Function error:", err.message);
    context.res = { status: 500, headers: CORS, body: JSON.stringify({ error: "Internal server error" }) };
  }
};
