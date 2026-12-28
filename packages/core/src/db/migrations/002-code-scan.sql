-- What the last scan of the Claude Code transcripts saw, so the next one reads only what changed.
CREATE TABLE code_session (
  session_id TEXT PRIMARY KEY,
  path TEXT NOT NULL,                        -- real path of the transcript
  mtime_ms INTEGER NOT NULL,
  size INTEGER NOT NULL,
  app_record TEXT NOT NULL                   -- title and archived flag from the desktop app, as JSON
) STRICT;
