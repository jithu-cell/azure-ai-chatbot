-- ============================================================
-- Azure AI ChatBot — SQL Schema Migration
-- Run in: Azure Portal → SQL Database → Query Editor
-- ============================================================

-- ── Create ChatHistory table ──────────────────────────────────
IF NOT EXISTS (
  SELECT 1 FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_NAME = 'ChatHistory'
)
BEGIN
  CREATE TABLE ChatHistory (
    id          INT           IDENTITY(1,1) PRIMARY KEY,
    userMessage NVARCHAR(2000) NOT NULL,
    botResponse NVARCHAR(4000) NOT NULL,
    sessionId   NVARCHAR(100)  NOT NULL,
    userId      NVARCHAR(200)  NOT NULL,
    createdAt   DATETIME2      DEFAULT GETUTCDATE()
  );
  PRINT 'ChatHistory table created.';
END
ELSE
BEGIN
  PRINT 'ChatHistory already exists — checking columns...';

  IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='ChatHistory' AND COLUMN_NAME='sessionId')
    ALTER TABLE ChatHistory ADD sessionId NVARCHAR(100) NULL;

  IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='ChatHistory' AND COLUMN_NAME='userId')
    ALTER TABLE ChatHistory ADD userId NVARCHAR(200) NULL;

  IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='ChatHistory' AND COLUMN_NAME='createdAt')
    ALTER TABLE ChatHistory ADD createdAt DATETIME2 DEFAULT GETUTCDATE();
END

-- ── Create PdfData table ──────────────────────────────────────
IF NOT EXISTS (
  SELECT 1 FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_NAME = 'PdfData'
)
BEGIN
  CREATE TABLE PdfData (
    id         INT           IDENTITY(1,1) PRIMARY KEY,
    content    NVARCHAR(MAX) NOT NULL,
    fileName   NVARCHAR(255) NOT NULL DEFAULT 'upload.pdf',
    uploadedAt DATETIME2     DEFAULT GETUTCDATE()
  );
  PRINT 'PdfData table created.';
END
ELSE
BEGIN
  PRINT 'PdfData already exists — checking columns...';

  IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='PdfData' AND COLUMN_NAME='fileName')
    ALTER TABLE PdfData ADD fileName NVARCHAR(255) DEFAULT 'upload.pdf';

  IF NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME='PdfData' AND COLUMN_NAME='uploadedAt')
    ALTER TABLE PdfData ADD uploadedAt DATETIME2 DEFAULT GETUTCDATE();
END

-- ── Indexes for performance ───────────────────────────────────
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_ChatHistory_userId_sessionId')
  CREATE INDEX IX_ChatHistory_userId_sessionId ON ChatHistory(userId, sessionId);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_ChatHistory_createdAt')
  CREATE INDEX IX_ChatHistory_createdAt ON ChatHistory(createdAt DESC);

PRINT 'Migration complete!';
