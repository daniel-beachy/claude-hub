-- The data model of docs/PLAN.md §4. Times are ISO 8601 UTC strings; IDs are text.
-- `rid` columns exist because VACUUM (used by backups) may renumber an implicit
-- rowid, which would point the full-text index at the wrong rows.

-- One row per import of a file or a transcript scan.
CREATE TABLE import_run (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('claude_ai', 'gemini', 'claude_code')),
  input TEXT NOT NULL,                       -- raw file name, or 'scan'
  input_sha256 TEXT,
  exported_at TEXT,                          -- when the source made the export; orders imports
  complete INTEGER NOT NULL DEFAULT 0,       -- held every chat, so a missing one is gone
  started_at TEXT NOT NULL,
  finished_at TEXT,
  chats_new INTEGER,
  chats_updated INTEGER,
  chats_gone INTEGER,
  messages_new INTEGER,
  warnings TEXT                              -- JSON array of {code, count, example_id}; never content
) STRICT;

CREATE TABLE project (
  id TEXT PRIMARY KEY,                       -- '<source>:<source_id>'
  source TEXT NOT NULL,
  source_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  instructions TEXT,
  created_at TEXT,
  updated_at TEXT,
  hidden INTEGER NOT NULL DEFAULT 0          -- from config: hidden from MCP
) STRICT;

CREATE TABLE chat (
  id TEXT PRIMARY KEY,                       -- '<source>:<source_id>'
  source TEXT NOT NULL CHECK (source IN ('claude_ai', 'gemini', 'claude_code')),
  source_id TEXT NOT NULL,
  title TEXT,
  summary TEXT,
  project_id TEXT REFERENCES project(id),
  project_link TEXT CHECK (project_link IN ('inferred', 'owner')),
  hidden INTEGER NOT NULL DEFAULT 0,         -- from config: hidden from MCP
  content_hash TEXT NOT NULL,                -- decides "changed"; the source's own dates can't
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,                  -- last message time
  message_count INTEGER NOT NULL,
  char_count INTEGER NOT NULL,
  grouping TEXT NOT NULL DEFAULT 'source' CHECK (grouping IN ('source', 'inferred')),
  scheduled INTEGER NOT NULL DEFAULT 0,      -- only scheduled prompts: never an open loop
  cwd TEXT,
  git_branch TEXT,
  url TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  first_run TEXT NOT NULL REFERENCES import_run(id),
  last_seen_run TEXT NOT NULL REFERENCES import_run(id),
  gone_at TEXT                               -- a newer full export no longer has it
) STRICT;
CREATE INDEX chat_updated ON chat(updated_at);
CREATE INDEX chat_project ON chat(project_id);

CREATE TABLE message (
  rid INTEGER PRIMARY KEY,                   -- message_fts.rowid
  id TEXT NOT NULL UNIQUE,                   -- '<chat id>:<source message id or seq>'
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,                      -- 0-based order within the main branch
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'agent')),
  created_at TEXT,
  text TEXT NOT NULL,
  char_count INTEGER NOT NULL,
  attachment_names TEXT,                     -- JSON array, if any
  UNIQUE (chat_id, seq)
) STRICT;

-- Text claude.ai extracted from attached files.
CREATE TABLE attachment (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES message(id) ON DELETE CASCADE,
  file_name TEXT,
  file_type TEXT,
  size INTEGER,
  extracted_text TEXT
) STRICT;
CREATE INDEX attachment_message ON attachment(message_id);

-- Keeps its own copy of the text so snippet() works. The importer inserts;
-- the trigger removes, also when a chat's deletion cascades.
CREATE VIRTUAL TABLE message_fts USING fts5(
  text, title, attachments,
  tokenize = 'porter unicode61 remove_diacritics 2'
);
CREATE TRIGGER message_fts_delete AFTER DELETE ON message BEGIN
  DELETE FROM message_fts WHERE rowid = old.rid;
END;

-- Markdown notes from the brain and the vault.
CREATE TABLE note (
  rid INTEGER PRIMARY KEY,                   -- note_fts.rowid
  path TEXT NOT NULL UNIQUE,                 -- '<store>:<path relative to its root>'
  store TEXT NOT NULL CHECK (store IN ('brain', 'vault')),
  title TEXT,
  mtime TEXT NOT NULL,
  text TEXT NOT NULL
) STRICT;
CREATE VIRTUAL TABLE note_fts USING fts5(
  title, text,
  content = 'note', content_rowid = 'rid',
  tokenize = 'porter unicode61 remove_diacritics 2'
);
CREATE TRIGGER note_fts_insert AFTER INSERT ON note BEGIN
  INSERT INTO note_fts(rowid, title, text) VALUES (new.rid, new.title, new.text);
END;
CREATE TRIGGER note_fts_delete AFTER DELETE ON note BEGIN
  INSERT INTO note_fts(note_fts, rowid, title, text) VALUES ('delete', old.rid, old.title, old.text);
END;
CREATE TRIGGER note_fts_update AFTER UPDATE ON note BEGIN
  INSERT INTO note_fts(note_fts, rowid, title, text) VALUES ('delete', old.rid, old.title, old.text);
  INSERT INTO note_fts(rowid, title, text) VALUES (new.rid, new.title, new.text);
END;

-- Open loops: one row per chat that rules flagged or someone judged.
CREATE TABLE loop (
  chat_id TEXT PRIMARY KEY REFERENCES chat(id) ON DELETE CASCADE,
  rule_score REAL NOT NULL,
  rule_reasons TEXT NOT NULL,                -- JSON array of rule codes
  rules_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'candidate'
    CHECK (status IN ('candidate', 'open', 'done', 'keep', 'dropped')),
  summary TEXT,                              -- what was left hanging
  next_step TEXT,                            -- what would close it
  judged_by TEXT CHECK (judged_by IN ('claude', 'owner')),
  judged_at TEXT,
  decided_by TEXT CHECK (decided_by IN ('claude', 'owner')),
  decided_at TEXT
) STRICT;
CREATE INDEX loop_status ON loop(status);

-- Labels for analyses and routing. Many per chat.
CREATE TABLE label (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  kind TEXT NOT NULL
    CHECK (kind IN ('area', 'topic', 'decision', 'advice', 'question', 'idea', 'saved')),
  value TEXT NOT NULL,
  message_id TEXT,                           -- evidence
  added_by TEXT NOT NULL CHECK (added_by IN ('rules', 'claude', 'owner')),
  confidence REAL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX label_chat ON label(chat_id);
CREATE INDEX label_kind ON label(kind, value);

CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;  -- JSON values
