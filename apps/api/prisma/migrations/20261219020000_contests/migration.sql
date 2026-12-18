-- CreateEnum
CREATE TYPE "ContestState" AS ENUM ('DRAFT', 'SCHEDULED', 'RUNNING', 'FROZEN', 'ENDED', 'FINALIZED');

-- CreateEnum
CREATE TYPE "Permission" AS ENUM ('ORGANIZER', 'JUDGE');

-- CreateEnum
CREATE TYPE "Decision" AS ENUM ('PENDING', 'AC', 'WA', 'TLE', 'MLE', 'RTE', 'CE');

-- CreateTable
CREATE TABLE "Contest" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "startAt" TIMESTAMPTZ(3) NOT NULL,
    "endAt" TIMESTAMPTZ(3) NOT NULL,
    "freezeAt" TIMESTAMPTZ(3),
    "revealAt" TIMESTAMPTZ(3),
    "state" "ContestState" NOT NULL DEFAULT 'DRAFT',
    "sequence" INTEGER NOT NULL DEFAULT 0,
    "scheduleVersion" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "Contest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Assignment" (
    "contestId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "permission" "Permission" NOT NULL,

    CONSTRAINT "Assignment_pkey" PRIMARY KEY ("contestId","userId")
);

-- CreateTable
CREATE TABLE "Team" (
    "contestId" UUID NOT NULL,
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("contestId","id")
);

-- CreateTable
CREATE TABLE "Member" (
    "contestId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "teamId" UUID NOT NULL,

    CONSTRAINT "Member_pkey" PRIMARY KEY ("contestId","userId")
);

-- CreateTable
CREATE TABLE "Problem" (
    "contestId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "statement" TEXT NOT NULL,

    CONSTRAINT "Problem_pkey" PRIMARY KEY ("contestId","label")
);

-- CreateTable
CREATE TABLE "Attempt" (
    "contestId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "actorId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "requestId" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,
    "note" TEXT,
    "link" TEXT,

    CONSTRAINT "Attempt_pkey" PRIMARY KEY ("contestId","sequence")
);

-- CreateTable
CREATE TABLE "Verdict" (
    "contestId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "attemptSequence" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "actorId" UUID NOT NULL,
    "decision" "Decision" NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL,
    "source" TEXT NOT NULL,
    "deliveryId" TEXT,

    CONSTRAINT "Verdict_pkey" PRIMARY KEY ("contestId","sequence")
);

-- CreateIndex
CREATE INDEX "Contest_startAt_idx" ON "Contest"("startAt");

-- CreateIndex
CREATE UNIQUE INDEX "Team_contestId_name_key" ON "Team"("contestId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Member_contestId_teamId_userId_key" ON "Member"("contestId", "teamId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "Attempt_contestId_actorId_requestId_key" ON "Attempt"("contestId", "actorId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "Verdict_deliveryId_key" ON "Verdict"("deliveryId");

-- CreateIndex
CREATE UNIQUE INDEX "Verdict_contestId_attemptSequence_revision_key" ON "Verdict"("contestId", "attemptSequence", "revision");

-- AddForeignKey
ALTER TABLE "Contest" ADD CONSTRAINT "Contest_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "Contest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Assignment" ADD CONSTRAINT "Assignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "Contest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Member" ADD CONSTRAINT "Member_contestId_teamId_fkey" FOREIGN KEY ("contestId", "teamId") REFERENCES "Team"("contestId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Member" ADD CONSTRAINT "Member_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Problem" ADD CONSTRAINT "Problem_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "Contest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attempt" ADD CONSTRAINT "Attempt_contestId_teamId_actorId_fkey" FOREIGN KEY ("contestId", "teamId", "actorId") REFERENCES "Member"("contestId", "teamId", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attempt" ADD CONSTRAINT "Attempt_contestId_label_fkey" FOREIGN KEY ("contestId", "label") REFERENCES "Problem"("contestId", "label") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Verdict" ADD CONSTRAINT "Verdict_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Verdict" ADD CONSTRAINT "Verdict_contestId_attemptSequence_fkey" FOREIGN KEY ("contestId", "attemptSequence") REFERENCES "Attempt"("contestId", "sequence") ON DELETE RESTRICT ON UPDATE CASCADE;
