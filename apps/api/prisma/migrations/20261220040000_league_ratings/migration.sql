BEGIN;
ALTER TABLE "League" ADD COLUMN version integer NOT NULL DEFAULT 0;
CREATE TABLE "LeagueTerm" (
  id uuid PRIMARY KEY,
  "leagueId" uuid NOT NULL REFERENCES "League"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" uuid NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "joinedAt" timestamptz(3) NOT NULL,
  "leftAt" timestamptz(3) NOT NULL CHECK ("leftAt" >= "joinedAt")
);
CREATE INDEX "LeagueTerm_userId_leftAt_idx" ON "LeagueTerm" ("userId","leftAt");
CREATE TABLE "LeagueRating" (
  "leagueId" uuid NOT NULL REFERENCES "League"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" uuid NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  category "Category" NOT NULL,
  rating double precision NOT NULL DEFAULT 1500,
  rd double precision NOT NULL DEFAULT 500,
  volatility double precision NOT NULL DEFAULT 0.09,
  "ratedAt" timestamptz(3),
  version integer NOT NULL DEFAULT 0,
  PRIMARY KEY ("leagueId","userId",category)
);
CREATE TABLE "LeagueHistory" (
  "leagueId" uuid NOT NULL,
  "userId" uuid NOT NULL,
  category "Category" NOT NULL,
  version integer NOT NULL,
  "reportId" uuid NOT NULL REFERENCES "Report"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "ratedAt" timestamptz(3) NOT NULL,
  before jsonb NOT NULL,
  after jsonb NOT NULL,
  algorithm text NOT NULL,
  PRIMARY KEY ("leagueId","userId",category,version),
  UNIQUE ("leagueId","reportId","userId"),
  FOREIGN KEY ("leagueId","userId",category) REFERENCES "LeagueRating"("leagueId","userId",category)
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE FUNCTION league_members_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  targets uuid[];
  target uuid;
  revision integer;
  details jsonb := '{}';
BEGIN
  IF TG_TABLE_NAME = 'User' THEN
    targets := ARRAY(SELECT "leagueId" FROM "LeagueMember" WHERE "userId" = NEW.id ORDER BY "leagueId");
  ELSIF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT FROM "League" WHERE id = OLD."leagueId") THEN RETURN NULL; END IF;
    INSERT INTO "LeagueTerm"(id,"leagueId","userId","joinedAt","leftAt")
      VALUES (gen_random_uuid(),OLD."leagueId",OLD."userId",OLD."joinedAt",clock_timestamp());
    targets := ARRAY[OLD."leagueId"];
    details := jsonb_build_object('removed', OLD."userId");
  ELSE
    targets := ARRAY[NEW."leagueId"];
  END IF;
  FOREACH target IN ARRAY targets LOOP
    UPDATE "League" SET version = version + 1 WHERE id = target RETURNING version INTO revision;
    INSERT INTO "Outbox"(id,aggregate,version,kind,payload)
      VALUES(gen_random_uuid(),'league:' || target,revision,'league.members',details);
  END LOOP;
  RETURN NULL;
END $$;

CREATE TRIGGER league_membership AFTER INSERT OR DELETE ON "LeagueMember"
FOR EACH ROW EXECUTE FUNCTION league_members_changed();
CREATE TRIGGER user_leagues AFTER UPDATE OF "disabledAt", handle ON "User"
FOR EACH ROW WHEN (OLD."disabledAt" IS DISTINCT FROM NEW."disabledAt" OR OLD.handle IS DISTINCT FROM NEW.handle)
EXECUTE FUNCTION league_members_changed();
COMMIT;
