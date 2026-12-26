-- Tags hidden by tidying: not shown, but still searchable and recoverable.
ALTER TABLE bookmarks ADD COLUMN keywords TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(keywords));

DROP TRIGGER bookmarks_ai;
DROP TRIGGER bookmarks_ad;
DROP TRIGGER bookmarks_au;
DROP TABLE bookmarks_fts;

CREATE VIRTUAL TABLE bookmarks_fts USING fts5 (
  title, url, description, note, tags, keywords,
  tokenize = 'unicode61 remove_diacritics 2'
);
INSERT INTO bookmarks_fts (rowid, title, url, description, note, tags, keywords)
  SELECT id, title, url, description, note, tags, keywords FROM bookmarks;

CREATE TRIGGER bookmarks_ai AFTER INSERT ON bookmarks BEGIN
  INSERT INTO bookmarks_fts (rowid, title, url, description, note, tags, keywords)
  VALUES (new.id, new.title, new.url, new.description, new.note, new.tags, new.keywords);
END;

CREATE TRIGGER bookmarks_ad AFTER DELETE ON bookmarks BEGIN
  DELETE FROM bookmarks_fts WHERE rowid = old.id;
END;

CREATE TRIGGER bookmarks_au AFTER UPDATE ON bookmarks BEGIN
  DELETE FROM bookmarks_fts WHERE rowid = old.id;
  INSERT INTO bookmarks_fts (rowid, title, url, description, note, tags, keywords)
  VALUES (new.id, new.title, new.url, new.description, new.note, new.tags, new.keywords);
END;
