BEGIN;

-- Preserve populated historical records outside the application schema.
DO $$
DECLARE
  entity text;
  populated boolean;
BEGIN
  FOREACH entity IN ARRAY ARRAY['RoundSheet','Entrant','Elimination','Verdict','Attempt','Problem','Member','Team','Assignment','Contest']
  LOOP
    EXECUTE format('LOCK TABLE %I IN ACCESS EXCLUSIVE MODE', entity);
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %I)', entity) INTO populated;
    IF populated THEN
      CREATE SCHEMA IF NOT EXISTS zugzwang_archive;
      EXECUTE format('CREATE TABLE zugzwang_archive.%I AS SELECT to_jsonb(t) AS record FROM %I t', entity, entity);
    END IF;
    EXECUTE format('DROP TABLE %I', entity);
  END LOOP;
END $$;

DROP TYPE "EliminationState", "Decision", "Permission", "ContestState";
ALTER TABLE "User" ALTER COLUMN role DROP DEFAULT;
ALTER TYPE "Role" RENAME TO "LegacyRole";
CREATE TYPE "Role" AS ENUM ('PLAYER', 'ADMIN');
ALTER TABLE "User" ALTER COLUMN role TYPE "Role"
  USING (CASE WHEN role::text = 'ADMIN' THEN 'ADMIN' ELSE 'PLAYER' END)::"Role";
ALTER TABLE "User" ALTER COLUMN role SET DEFAULT 'PLAYER';
DROP TYPE "LegacyRole";

COMMIT;
