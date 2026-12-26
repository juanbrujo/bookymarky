-- When it was archived. Empty: it is in the library.
ALTER TABLE bookmarks ADD COLUMN archived_at TEXT NOT NULL DEFAULT '';
