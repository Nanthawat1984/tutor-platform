ALTER TABLE teacher_profiles ADD COLUMN total_students INTEGER NOT NULL DEFAULT 0 CHECK (total_students >= 0);
ALTER TABLE teacher_profiles ADD COLUMN rating REAL NOT NULL DEFAULT 0 CHECK (rating >= 0 AND rating <= 5);
ALTER TABLE teacher_profiles ADD COLUMN total_reviews INTEGER NOT NULL DEFAULT 0 CHECK (total_reviews >= 0);
