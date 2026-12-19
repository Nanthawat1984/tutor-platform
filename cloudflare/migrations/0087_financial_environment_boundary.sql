-- Note: Fresh Live databases must pre-seed (1,'live') before applying 0087
-- Note: Remote D1 reports PRAGMA recursive_triggers=0, where INSERT OR REPLACE can bypass BEFORE DELETE
-- Normal app code must never write to application_financial_environment
CREATE TABLE IF NOT EXISTS application_financial_environment (
  id INTEGER PRIMARY KEY NOT NULL CHECK(id=1),
  environment TEXT NOT NULL CHECK(environment IN ('sandbox','live'))
) STRICT;
INSERT OR IGNORE INTO application_financial_environment(id,environment) VALUES(1,'sandbox');

CREATE TRIGGER IF NOT EXISTS protect_financial_environment BEFORE UPDATE ON application_financial_environment
WHEN NEW.id<>OLD.id OR NEW.environment<>OLD.environment
BEGIN SELECT RAISE(ABORT,'financial_environment_immutable'); END;
CREATE TRIGGER IF NOT EXISTS retain_financial_environment BEFORE DELETE ON application_financial_environment
BEGIN SELECT RAISE(ABORT,'financial_environment_required'); END;
