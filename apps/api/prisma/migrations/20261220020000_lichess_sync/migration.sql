BEGIN;
ALTER TABLE "User"
  ADD COLUMN "syncSince" timestamptz(3),
  ADD COLUMN "syncedAt" timestamptz(3),
  ADD COLUMN "syncSkipped" integer NOT NULL DEFAULT 0;
UPDATE "User" SET "syncSince" = now() - interval '30 days' WHERE "lichessId" IS NOT NULL;
ALTER TABLE "Report" ALTER COLUMN "opponentId" DROP NOT NULL,
  ADD COLUMN "externalId" text,
  ADD COLUMN "externalRating" integer,
  ADD COLUMN "externalRd" integer,
  ADD CONSTRAINT "opponent_identity" CHECK (
    ("opponentId" IS NOT NULL AND "externalId" IS NULL AND "externalRating" IS NULL AND "externalRd" IS NULL)
    OR ("sourceId" IS NOT NULL AND "externalId" IS NOT NULL
       AND "externalRating" IS NOT NULL AND "externalRating" > 0 AND "externalRd" IS NOT NULL AND "externalRd" IN (110,500))
  );
DROP INDEX "unique_game";
CREATE UNIQUE INDEX "unique_game" ON "Report" (
  LEAST("reporterId","opponentId"), GREATEST("reporterId","opponentId"), "finishedAt"
) WHERE "opponentId" IS NOT NULL;
CREATE INDEX "Report_reporterId_externalId_finishedAt_idx" ON "Report" ("reporterId","externalId","finishedAt");
COMMIT;
