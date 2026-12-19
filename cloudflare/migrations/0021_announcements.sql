CREATE TABLE announcements (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  audience TEXT NOT NULL DEFAULT 'all' CHECK (audience IN ('all', 'parent', 'teacher')),
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('promotion', 'news', 'general')),
  link_url TEXT,
  is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1)),
  published INTEGER NOT NULL DEFAULT 1 CHECK (published IN (0, 1)),
  published_at INTEGER,
  expires_at INTEGER,
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX announcements_audience_idx ON announcements (audience, published, is_pinned, published_at DESC);
CREATE INDEX announcements_created_idx ON announcements (created_at DESC);
