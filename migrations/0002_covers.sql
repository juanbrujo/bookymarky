-- Our own copy of the cover in R2, with its size for the masonry layout.
ALTER TABLE bookmarks ADD COLUMN cover TEXT NOT NULL DEFAULT '';
ALTER TABLE bookmarks ADD COLUMN cover_w INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookmarks ADD COLUMN cover_h INTEGER NOT NULL DEFAULT 0;
-- Empty: the cover has not been looked up yet.
ALTER TABLE bookmarks ADD COLUMN checked_at TEXT NOT NULL DEFAULT '';
