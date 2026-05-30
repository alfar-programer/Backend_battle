/**
 * PRD-05 — Dispute Service
 *
 * Manages the DISPUTED battle lifecycle: opening and resolving disputes.
 *
 * ADR-01 BOUNDARY: this file MUST NOT import Socket.IO or BullMQ.
 * The dispute worker enqueues the resolution domain event after calling
 * resolveDispute().
 */
import { revertAndReapplyRating } from './rating.service.js'

// ─── Open a dispute ──────────────────────────────────────────────────────────

/**
 * Mark a battle as DISPUTED.
 * Idempotent: if the battle is already DISPUTED, this is a no-op.
 *
 * @param {{
 *   prisma: import('@prisma/client').PrismaClient,
 *   battleId: string,
 *   disputedBy: string,
 *   reason: string,
 * }} opts
 * @returns {Promise<import('@prisma/client').Battle>}
 */
export const openDispute = async ({ prisma, battleId, disputedBy, reason }) => {
  // Only battles in COMPLETED or IN_PROGRESS can be disputed
  const battle = await prisma.battle.findUnique({
    where: { id: battleId },
    select: { id: true, status: true, player1Id: true, player2Id: true },
  })

  if (!battle) {
    const err = new Error('Battle not found')
    err.code = 'NOT_FOUND'
    throw err
  }

  // Verify the caller is a participant
  if (battle.player1Id !== disputedBy && battle.player2Id !== disputedBy) {
    const err = new Error('Only battle participants may open a dispute')
    err.code = 'AUTHORIZATION_ERROR'
    throw err
  }

  if (battle.status === 'DISPUTED') {
    // Already disputed — idempotent
    return battle
  }

  if (!['COMPLETED', 'IN_PROGRESS', 'TIMEOUT'].includes(battle.status)) {
    const err = new Error(`Battle in status ${battle.status} cannot be disputed`)
    err.code = 'CONFLICT'
    throw err
  }

  return prisma.battle.update({
    where: { id: battleId },
    data: { status: 'DISPUTED', disputeReason: reason },
  })
}

// ─── List disputed battles ───────────────────────────────────────────────────

/**
 * Return paginated disputed battles with player summaries and submission count.
 *
 * @param {{
 *   prisma: import('@prisma/client').PrismaClient,
 *   page?: number,
 *   limit?: number,
 * }} opts
 * @returns {Promise<{ data: object[], total: number }>}
 */
export const listDisputedBattles = async ({ prisma, page = 1, limit = 20 }) => {
  const skip = (page - 1) * limit

  const [data, total] = await Promise.all([
    prisma.battle.findMany({
      where: { status: 'DISPUTED' },
      skip,
      take: limit,
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        disputeReason: true,
        updatedAt: true,
        createdAt: true,
        player1: { select: { id: true, username: true, rating: true, avatarUrl: true } },
        player2: { select: { id: true, username: true, rating: true, avatarUrl: true } },
        _count: { select: { submissions: true } },
      },
    }),
    prisma.battle.count({ where: { status: 'DISPUTED' } }),
  ])

  return { data, total, page, limit }
}

// ─── Get dispute detail ──────────────────────────────────────────────────────

/**
 * Return full battle detail for the dispute review UI.
 * Includes all submissions (timeline), both players, and rating history.
 *
 * @param {{ prisma: import('@prisma/client').PrismaClient, battleId: string }} opts
 * @returns {Promise<object>}
 */
export const getDisputeDetail = async ({ prisma, battleId }) => {
  const battle = await prisma.battle.findUnique({
    where: { id: battleId },
    include: {
      player1: { select: { id: true, username: true, rating: true, avatarUrl: true } },
      player2: { select: { id: true, username: true, rating: true, avatarUrl: true } },
      submissions: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          userId: true,
          language: true,
          status: true,
          testCasesPassed: true,
          testCasesTotal: true,
          executionTime: true,
          createdAt: true,
        },
      },
      ratingHistory: {
        orderBy: { createdAt: 'desc' },
        select: { userId: true, oldRating: true, newRating: true, delta: true, reason: true, createdAt: true },
      },
    },
  })

  if (!battle) {
    const err = new Error('Battle not found')
    err.code = 'NOT_FOUND'
    throw err
  }

  return battle
}

// ─── Resolve a dispute ───────────────────────────────────────────────────────

/**
 * Admin-only: resolve a disputed battle.
 *
 * Steps (all in a single DB transaction):
 *   1. Set Battle.winnerId + Battle.status = COMPLETED
 *   2. Revert old rating delta + apply new Elo result
 *
 * Callers (the dispute worker) are responsible for:
 *   - Updating the Redis leaderboard
 *   - Enqueuing the `dispute.resolved` domain event
 *
 * @param {{
 *   prisma: import('@prisma/client').PrismaClient,
 *   battleId: string,
 *   winnerId: string | null,   null = draw
 *   adminReason: string,
 * }} opts
 * @returns {Promise<{ battle: object, ratingChanges: object }>}
 */
export const resolveDispute = async ({ prisma, battleId, winnerId, adminReason }) => {
  let ratingChanges

  await prisma.$transaction(async (tx) => {
    const battle = await tx.battle.findUnique({
      where: { id: battleId },
      select: { id: true, status: true, player1Id: true, player2Id: true },
    })

    if (!battle) {
      const err = new Error('Battle not found')
      err.code = 'NOT_FOUND'
      throw err
    }

    if (battle.status !== 'DISPUTED') {
      const err = new Error('Battle is not in DISPUTED status')
      err.code = 'CONFLICT'
      throw err
    }

    await tx.battle.update({
      where: { id: battleId },
      data: { status: 'COMPLETED', winnerId: winnerId ?? null },
    })

    // revertAndReapplyRating creates its own inner transaction —
    // pass the tx client so it participates in the outer one.
    ratingChanges = await revertAndReapplyRating({
      prisma: tx,
      battleId,
      newWinnerId: winnerId,
      adminReason,
    })
  })

  const resolvedBattle = await prisma.battle.findUnique({
    where: { id: battleId },
    include: {
      player1: { select: { id: true, username: true, rating: true } },
      player2: { select: { id: true, username: true, rating: true } },
      winner: { select: { id: true, username: true } },
    },
  })

  return { battle: resolvedBattle, ratingChanges }
}
