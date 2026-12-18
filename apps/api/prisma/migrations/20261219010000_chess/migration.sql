-- CreateEnum
CREATE TYPE "Category" AS ENUM ('ULTRABULLET', 'BULLET', 'BLITZ', 'RAPID', 'CLASSICAL');

-- CreateEnum
CREATE TYPE "ReportStatus" AS ENUM ('PENDING', 'DISPUTED', 'CONFIRMED', 'VOID', 'EXPIRED');

-- CreateEnum
CREATE TYPE "Outcome" AS ENUM ('WIN', 'DRAW', 'LOSS');

-- CreateTable
CREATE TABLE "Report" (
    "id" UUID NOT NULL,
    "reporterId" UUID NOT NULL,
    "opponentId" UUID NOT NULL,
    "reporterWhite" BOOLEAN NOT NULL,
    "outcome" "Outcome" NOT NULL,
    "baseSeconds" INTEGER NOT NULL,
    "incrementSeconds" INTEGER NOT NULL,
    "category" "Category" NOT NULL,
    "finishedAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL DEFAULT now() + interval '24 hours',
    "status" "ReportStatus" NOT NULL DEFAULT 'PENDING',
    "pgn" TEXT,
    "link" TEXT,
    "sourceId" TEXT,
    "dispute" TEXT,
    "reason" TEXT,
    "resolvedBy" UUID,
    "resolvedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Rating" (
    "userId" UUID NOT NULL,
    "category" "Category" NOT NULL,
    "rating" DOUBLE PRECISION NOT NULL DEFAULT 1500,
    "rd" DOUBLE PRECISION NOT NULL DEFAULT 500,
    "volatility" DOUBLE PRECISION NOT NULL DEFAULT 0.09,
    "ratedAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Rating_pkey" PRIMARY KEY ("userId","category")
);

-- CreateTable
CREATE TABLE "History" (
    "userId" UUID NOT NULL,
    "category" "Category" NOT NULL,
    "version" INTEGER NOT NULL,
    "reportId" UUID NOT NULL,
    "ratedAt" TIMESTAMPTZ(3) NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB NOT NULL,
    "algorithm" TEXT NOT NULL,

    CONSTRAINT "History_pkey" PRIMARY KEY ("userId","category","version")
);

-- CreateTable
CREATE TABLE "PairDay" (
    "pair" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "PairDay_pkey" PRIMARY KEY ("pair","day")
);

-- CreateTable
CREATE TABLE "Outbox" (
    "id" UUID NOT NULL,
    "aggregate" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "publishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Report_sourceId_key" ON "Report"("sourceId");

-- CreateIndex
CREATE INDEX "Report_status_expiresAt_idx" ON "Report"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "Report_opponentId_createdAt_idx" ON "Report"("opponentId", "createdAt");

-- CreateIndex
CREATE INDEX "Report_reporterId_createdAt_idx" ON "Report"("reporterId", "createdAt");

-- CreateIndex
CREATE INDEX "Rating_category_rating_idx" ON "Rating"("category", "rating");

-- CreateIndex
CREATE UNIQUE INDEX "History_reportId_userId_key" ON "History"("reportId", "userId");

-- CreateIndex
CREATE INDEX "Outbox_publishedAt_createdAt_idx" ON "Outbox"("publishedAt", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Outbox_aggregate_version_key" ON "Outbox"("aggregate", "version");

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_opponentId_fkey" FOREIGN KEY ("opponentId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_resolvedBy_fkey" FOREIGN KEY ("resolvedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "History" ADD CONSTRAINT "History_userId_category_fkey" FOREIGN KEY ("userId", "category") REFERENCES "Rating"("userId", "category") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "History" ADD CONSTRAINT "History_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "Report"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Report" ADD CONSTRAINT "distinct_players" CHECK ("reporterId" <> "opponentId");
CREATE UNIQUE INDEX "unique_game" ON "Report" (
  LEAST("reporterId","opponentId"), GREATEST("reporterId","opponentId"), "finishedAt"
);
