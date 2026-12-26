CREATE TABLE bookmarks (
  id INTEGER PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_bookmarks_created ON bookmarks (created_at DESC, id DESC);

CREATE VIRTUAL TABLE bookmarks_fts USING fts5 (
  title, url, description, note, tags,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER bookmarks_ai AFTER INSERT ON bookmarks BEGIN
  INSERT INTO bookmarks_fts (rowid, title, url, description, note, tags)
  VALUES (new.id, new.title, new.url, new.description, new.note, new.tags);
END;

CREATE TRIGGER bookmarks_ad AFTER DELETE ON bookmarks BEGIN
  DELETE FROM bookmarks_fts WHERE rowid = old.id;
END;

CREATE TRIGGER bookmarks_au AFTER UPDATE ON bookmarks BEGIN
  DELETE FROM bookmarks_fts WHERE rowid = old.id;
  INSERT INTO bookmarks_fts (rowid, title, url, description, note, tags)
  VALUES (new.id, new.title, new.url, new.description, new.note, new.tags);
END;
