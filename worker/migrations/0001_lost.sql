CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('lost', 'found')),
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  campus TEXT NOT NULL,
  place TEXT NOT NULL,
  day TEXT NOT NULL,
  description TEXT NOT NULL,
  photo BLOB,
  created INTEGER NOT NULL,
  closed INTEGER
);
CREATE INDEX recent_posts ON posts(closed, created DESC);
CREATE INDEX owned_posts ON posts(owner, created DESC);

CREATE TABLE clues (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,
  note TEXT NOT NULL,
  contact TEXT NOT NULL,
  created INTEGER NOT NULL,
  UNIQUE(post_id, sender)
);
CREATE INDEX sent_clues ON clues(sender, created DESC);
CREATE TRIGGER clear_clues AFTER UPDATE OF closed ON posts
WHEN NEW.closed IS NOT NULL
BEGIN
  DELETE FROM clues WHERE post_id = NEW.id;
END;
