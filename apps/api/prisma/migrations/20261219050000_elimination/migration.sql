CREATE TYPE "EliminationState" AS ENUM ('SCHEDULED', 'RUNNING', 'WAITING', 'FINISHED');
CREATE TABLE "Elimination" (
  id UUID PRIMARY KEY,
  "ownerId" UUID NOT NULL REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  title TEXT NOT NULL,
  "startAt" TIMESTAMPTZ(3) NOT NULL,
  "roundMinutes" INT NOT NULL CHECK ("roundMinutes" > 0),
  "placementPoints" INT[] NOT NULL,
  "killPoints" INT NOT NULL CHECK ("killPoints" >= 0),
  "cutPercent" INT NOT NULL CHECK ("cutPercent" BETWEEN 1 AND 100),
  state "EliminationState" NOT NULL DEFAULT 'SCHEDULED',
  round INT NOT NULL DEFAULT 0,
  deadline TIMESTAMPTZ(3),
  version INT NOT NULL DEFAULT 0
);
CREATE INDEX "Elimination_startAt_id_idx" ON "Elimination" ("startAt", id);
CREATE INDEX "Elimination_deadline_idx" ON "Elimination" (deadline);
CREATE TABLE "Entrant" (
  "seriesId" UUID NOT NULL REFERENCES "Elimination"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  "userId" UUID NOT NULL REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  "eliminatedIn" INT CHECK ("eliminatedIn" > 0),
  PRIMARY KEY ("seriesId", "userId")
);
CREATE TABLE "RoundSheet" (
  "seriesId" UUID NOT NULL REFERENCES "Elimination"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  round INT NOT NULL CHECK (round > 0),
  results JSONB NOT NULL,
  "submittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMPTZ(3),
  PRIMARY KEY ("seriesId", round)
);
