ALTER TABLE students ADD COLUMN school TEXT
  CHECK (school IS NULL OR length(trim(school)) <= 160);
ALTER TABLE students ADD COLUMN notes TEXT
  CHECK (notes IS NULL OR length(trim(notes)) <= 1000);
ALTER TABLE students ADD COLUMN photo_path TEXT;
