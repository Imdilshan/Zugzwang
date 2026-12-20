BEGIN;
CREATE TABLE "League" (
  id uuid PRIMARY KEY,
  name varchar(80) NOT NULL CHECK (length(trim(name)) > 0),
  "ownerId" uuid NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  "inviteHash" text UNIQUE,
  "inviteExpiry" timestamptz(3),
  CHECK (("inviteHash" IS NULL) = ("inviteExpiry" IS NULL))
);
CREATE INDEX "League_ownerId_idx" ON "League" ("ownerId");
CREATE TABLE "LeagueMember" (
  "leagueId" uuid NOT NULL REFERENCES "League"(id) ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" uuid NOT NULL REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  "joinedAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("leagueId", "userId")
);
CREATE INDEX "LeagueMember_userId_joinedAt_idx" ON "LeagueMember" ("userId","joinedAt");
COMMIT;
