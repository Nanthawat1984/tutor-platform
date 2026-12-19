CREATE TABLE announcement_images (
  id TEXT PRIMARY KEY NOT NULL,
  announcement_id TEXT NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 4),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE INDEX announcement_images_announcement_idx
  ON announcement_images (announcement_id, position);
