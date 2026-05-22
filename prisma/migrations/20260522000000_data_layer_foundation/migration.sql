-- PRD-01: data-layer foundation.
-- Keep this migration transaction-free so PostgreSQL can build indexes CONCURRENTLY.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "Battle" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "Problem" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "Submission" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);

ALTER TABLE "Submission" ADD COLUMN IF NOT EXISTS "submissionKey" TEXT;
ALTER TABLE "Submission" ADD COLUMN IF NOT EXISTS "submissionBucket" TEXT;
ALTER TABLE "Submission" ALTER COLUMN "code" DROP NOT NULL;

ALTER TABLE "Rank" DROP CONSTRAINT IF EXISTS "Rank_userId_key";

CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "Rank_userId_season_key"
  ON "Rank"("userId", "season");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "User_rating_idx"
  ON "User"("rating");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "User_createdAt_idx"
  ON "User"("createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "User_deletedAt_idx"
  ON "User"("deletedAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "Battle_status_player1Id_player2Id_createdAt_idx"
  ON "Battle"("status", "player1Id", "player2Id", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Battle_deletedAt_idx"
  ON "Battle"("deletedAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "Submission_battleId_userId_status_createdAt_idx"
  ON "Submission"("battleId", "userId", "status", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Submission_deletedAt_idx"
  ON "Submission"("deletedAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "Problem_difficulty_isActive_idx"
  ON "Problem"("difficulty", "isActive");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Problem_deletedAt_idx"
  ON "Problem"("deletedAt");

CREATE INDEX CONCURRENTLY IF NOT EXISTS "Rank_rating_season_idx"
  ON "Rank"("rating", "season");
