/**
 * PRD-05 — Rating Service
 *
 * Pure Elo / MMR business logic.  All I/O (Prisma) is injected via parameters
 * so the pure calculation functions can be unit-tested without any DB.
 *
 * ADR-01 BOUNDARY: this file MUST NOT import Socket.IO or BullMQ.
 * Rating workers call this service after receiving a BullMQ job.
 */
import { config } from '../config/app.js'

// ─── Pure Elo maths ──────────────────────────────────────────────────────────

/**
 * Expected score for player A when facing player B.
 * Returns a probability in [0, 1].
 *
 * @param {number} ratingA
 * @param {number} ratingB
 * @returns {number}
 */
export const expectedScore = (ratingA, ratingB) =>
  1 / (1 + Math.pow(10, (ratingB - ratingA) / 400))

/**
 * Pick the correct K-factor for this player.
 * Provisional players (< provisionalGames battles) use a higher K.
 *
 * @param {number} battlesCount
 * @param {object} [ratingCfg]
 * @returns {number}
 */
export const kFactor = (battlesCount, ratingCfg = config.rating) => {
  return battlesCount < ratingCfg.provisionalGames
    ? ratingCfg.provisionalKFactor
    : ratingCfg.kFactor
}

/**
 * Compute the new Elo rating for one player.
 *
 * @param {number} rating      Current rating
 * @param {number} battlesCount  Number of ranked battles completed so far
 * @param {number} expected    Expected score from expectedScore()
 * @param {number} actual      1 = win, 0.5 = draw, 0 = loss
 * @param {object} [ratingCfg]
 * @returns {number}  New rating (rounded to nearest integer)
 */
export const computeNewRating = (
  rating,
  battlesCount,
  expected,
  actual,
  ratingCfg = config.rating,
) => Math.round(rating + kFactor(battlesCount, ratingCfg) * (actual - expected))

// ─── DB operations ──────────────────────────────────────────────────────────

/**
 * Apply Elo rating update for both players of a completed battle.
 *
 * Runs inside a single Prisma transaction:
 *   1. Fetch both users (rating + battlesCount)
 *   2. Compute new ratings
 *   3. Update User.rating, wins/losses/draws, battlesCount for both
 *   4. Write RatingHistory row for each player
 *
 * @param {{
 *   prisma: import('@prisma/client').PrismaClient,
 *   battleId: string,
 *   player1Id: string,
 *   player2Id: string,
 *   winnerId: string | null,   null = draw
 *   reason?: string
 * }} opts
 * @returns {Promise<{ player1: { oldRating, newRating, delta }, player2: { oldRating, newRating, delta } }>}
 */
export const applyRatingUpdate = async ({
  prisma,
  battleId,
  player1Id,
  player2Id,
  winnerId,
  reason = 'battle_completed',
}) => {
  return prisma.$transaction(async (tx) => {
    const [p1, p2] = await Promise.all([
      tx.user.findUniqueOrThrow({
        where: { id: player1Id },
        select: { rating: true, battlesCount: true, wins: true, losses: true, draws: true },
      }),
      tx.user.findUniqueOrThrow({
        where: { id: player2Id },
        select: { rating: true, battlesCount: true, wins: true, losses: true, draws: true },
      }),
    ])

    const isDraw = winnerId === null
    const p1Actual = isDraw ? 0.5 : winnerId === player1Id ? 1 : 0
    const p2Actual = isDraw ? 0.5 : winnerId === player2Id ? 1 : 0

    const p1Expected = expectedScore(p1.rating, p2.rating)
    const p2Expected = expectedScore(p2.rating, p1.rating)

    const p1NewRating = computeNewRating(p1.rating, p1.battlesCount, p1Expected, p1Actual)
    const p2NewRating = computeNewRating(p2.rating, p2.battlesCount, p2Expected, p2Actual)

    const p1Delta = p1NewRating - p1.rating
    const p2Delta = p2NewRating - p2.rating

    // Update both users
    await Promise.all([
      tx.user.update({
        where: { id: player1Id },
        data: {
          rating: p1NewRating,
          battlesCount: { increment: 1 },
          wins: winnerId === player1Id ? { increment: 1 } : undefined,
          losses: !isDraw && winnerId !== player1Id ? { increment: 1 } : undefined,
          draws: isDraw ? { increment: 1 } : undefined,
          lastBattleAt: new Date(),
        },
      }),
      tx.user.update({
        where: { id: player2Id },
        data: {
          rating: p2NewRating,
          battlesCount: { increment: 1 },
          wins: winnerId === player2Id ? { increment: 1 } : undefined,
          losses: !isDraw && winnerId !== player2Id ? { increment: 1 } : undefined,
          draws: isDraw ? { increment: 1 } : undefined,
          lastBattleAt: new Date(),
        },
      }),
    ])

    // Write immutable audit trail
    await tx.ratingHistory.createMany({
      data: [
        {
          userId: player1Id,
          battleId,
          oldRating: p1.rating,
          newRating: p1NewRating,
          delta: p1Delta,
          reason,
        },
        {
          userId: player2Id,
          battleId,
          oldRating: p2.rating,
          newRating: p2NewRating,
          delta: p2Delta,
          reason,
        },
      ],
    })

    return {
      player1: { oldRating: p1.rating, newRating: p1NewRating, delta: p1Delta },
      player2: { oldRating: p2.rating, newRating: p2NewRating, delta: p2Delta },
    }
  })
}

/**
 * Revert the previous rating delta for a battle and apply a new one.
 * Used by the dispute resolution worker.
 *
 * The revert is approximate: we add the inverse of the last recorded
 * RatingHistory row for this battle (rather than a full recalculation
 * of the entire ladder), which is fast and good enough for dispute use.
 *
 * @param {{
 *   prisma: import('@prisma/client').PrismaClient,
 *   battleId: string,
 *   newWinnerId: string | null,
 *   adminReason?: string
 * }} opts
 * @returns {Promise<void>}
 */
export const revertAndReapplyRating = async ({
  prisma,
  battleId,
  newWinnerId,
  adminReason = 'dispute_resolved',
}) => {
  return prisma.$transaction(async (tx) => {
    const battle = await tx.battle.findUniqueOrThrow({
      where: { id: battleId },
      select: { player1Id: true, player2Id: true },
    })

    // Fetch the original RatingHistory rows for this battle
    const history = await tx.ratingHistory.findMany({
      where: { battleId },
      orderBy: { createdAt: 'desc' },
    })

    if (history.length === 0) {
      // No prior history — apply fresh (handles case where rating update never ran)
      return applyRatingUpdate({
        prisma: tx,
        battleId,
        player1Id: battle.player1Id,
        player2Id: battle.player2Id,
        winnerId: newWinnerId,
        reason: adminReason,
      })
    }

    // Revert old rating changes
    for (const row of history) {
      await tx.user.update({
        where: { id: row.userId },
        data: { rating: { decrement: row.delta } },
      })
    }

    // Apply new result
    await applyRatingUpdate({
      prisma: tx,
      battleId,
      player1Id: battle.player1Id,
      player2Id: battle.player2Id,
      winnerId: newWinnerId,
      reason: adminReason,
    })
  })
}
