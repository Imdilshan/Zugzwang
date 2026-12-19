ALTER TABLE "User" ADD COLUMN "lichessId" TEXT;
CREATE UNIQUE INDEX "User_lichessId_key" ON "User"("lichessId");
ALTER TABLE "Contest" ADD COLUMN "judgeKey" TEXT;
