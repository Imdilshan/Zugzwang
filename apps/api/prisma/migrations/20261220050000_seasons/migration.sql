BEGIN;
CREATE TABLE "Season" (
  id uuid PRIMARY KEY,
  "leagueId" uuid NOT NULL REFERENCES "League"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  name varchar(80) NOT NULL CHECK (length(trim(name)) > 0),
  "startsAt" timestamptz(3) NOT NULL,
  "endsAt" timestamptz(3) NOT NULL,
  deadline timestamptz(3) NOT NULL,
  "finalizedAt" timestamptz(3),
  CHECK ("startsAt" < "endsAt" AND deadline = "endsAt" + interval '24 hours'),
  CHECK ("finalizedAt" IS NULL OR "finalizedAt" >= deadline)
);
CREATE INDEX "Season_leagueId_startsAt_idx" ON "Season" ("leagueId","startsAt");
CREATE INDEX "Season_finalizedAt_deadline_idx" ON "Season" ("finalizedAt",deadline);
CREATE TABLE "SeasonRating" (
  "seasonId" uuid NOT NULL REFERENCES "Season"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" uuid NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  category "Category" NOT NULL,
  rating double precision NOT NULL DEFAULT 1500,
  rd double precision NOT NULL DEFAULT 500,
  volatility double precision NOT NULL DEFAULT 0.09,
  "ratedAt" timestamptz(3),
  games integer NOT NULL DEFAULT 0,
  PRIMARY KEY ("seasonId","userId",category)
);
CREATE TABLE "SeasonResult" (
  "seasonId" uuid NOT NULL REFERENCES "Season"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" uuid NOT NULL,
  category "Category" NOT NULL,
  handle text NOT NULL,
  rating double precision NOT NULL,
  rd double precision NOT NULL,
  volatility double precision NOT NULL,
  "ratedAt" timestamptz(3),
  games integer NOT NULL,
  rank integer NOT NULL,
  champion boolean NOT NULL,
  PRIMARY KEY ("seasonId",category,"userId")
);
CREATE INDEX "SeasonResult_seasonId_category_rank_idx" ON "SeasonResult" ("seasonId",category,rank);
COMMIT;
