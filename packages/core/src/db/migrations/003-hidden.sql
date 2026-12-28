-- What the owner hid from other sessions, copied from config.json (PLAN §7). A view
-- applies it, so a chat imported a second ago is hidden too, without a flag to set.
CREATE TABLE hidden (
  kind TEXT NOT NULL CHECK (kind IN ('project', 'chat')),
  value TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (kind, value)
) STRICT;

-- A project is named by its name or ID. A Claude Code session has no project, so
-- any folder of that name in its path counts.
CREATE VIEW visible_chat AS
SELECT c.* FROM chat c
WHERE NOT EXISTS (SELECT 1 FROM hidden h WHERE h.kind = 'chat' AND h.value IN (c.id, c.source_id))
  AND NOT EXISTS (
    SELECT 1 FROM hidden h LEFT JOIN project p ON p.id = c.project_id
    WHERE h.kind = 'project'
      AND (p.name = h.value COLLATE NOCASE OR h.value IN (p.id, p.source_id)
        OR instr(lower('/' || replace(c.cwd, '\', '/') || '/'), lower('/' || h.value || '/')) > 0)
  );

CREATE VIEW visible_project AS
SELECT p.* FROM project p
WHERE NOT EXISTS (
  SELECT 1 FROM hidden h WHERE h.kind = 'project'
    AND (p.name = h.value COLLATE NOCASE OR h.value IN (p.id, p.source_id))
);
