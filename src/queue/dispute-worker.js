/**
 * PRD-05 — Dispute Worker
 *
 * Consumes jobs from `dispute.resolve` queue.
 *
 * ADR-01 BOUNDARY RULE:
 *   This file MUST NOT import Socket.IO or emit directly to clients.
 */
import { pathToFileURL } from 'node:url'
import prisma from '../database/index.js'
import * as disputeService from '../services/dispute.service.js'
import * as cacheService from '../services/cache.service.js'
import { createBullMQConnection } from './connection.js'
import {
  QUEUE_NAMES,
  EXECUTION_JOB_DEFAULTS,
  enqueueRealtimeEvent,
} from './queues.js'

/**
 * Processor for `resolve-dispute` jobs.
 *
 * @param {import('bullmq').Job} job
 * @param {{ prisma, disputeService, cacheService, logger }} deps
 */
export const processDisputeResolutionJob = async (
  job,
  {
    prisma: prismaClient = prisma,
    dispute = disputeService,
    cache = cacheService,
    logger = console,
  } = {},
) => {
  const { battleId, winnerId, adminReason } = job.data

  logger.info?.(`[dispute-worker] Resolving dispute for battle ${battleId}`)

  try {
    // 1. Resolve dispute in DB (including rating revert/apply)
    const { battle, ratingChanges } = await dispute.resolveDispute({
      prisma: prismaClient,
      battleId,
      winnerId,
      adminReason,
    })

    // 2. Update Redis leaderboard
    const { createBullMQConnection } = await import('./connection.js')
    const { default: Redis } = await import('ioredis')
    const redisOptions = createBullMQConnection()
    const redis = new Redis(redisOptions)

    try {
      await Promise.all([
        cache.updateLeaderboard({
          redis,
          userId: battle.player1Id,
          rating: battle.player1.rating,
        }),
        cache.updateLeaderboard({
          redis,
          userId: battle.player2Id,
          rating: battle.player2.rating,
        }),
      ])
    } finally {
      await redis.quit()
    }

    // 3. Emit domain event
    await enqueueRealtimeEvent('dispute.resolved', {
      battleId,
      winnerId,
      player1Id: battle.player1Id,
      player2Id: battle.player2Id,
      reason: adminReason,
    })

    logger.info?.(`[dispute-worker] Dispute for battle ${battleId} resolved successfully`)
    return { battleId, winnerId }
  } catch (err) {
    logger.error?.(`[dispute-worker] Failed to resolve dispute for battle ${battleId}: ${err.message}`)
    throw err
  }
}

/**
 * Start the dispute worker.
 */
export const createDisputeWorker = async ({
  connection = createBullMQConnection(),
  logger = console,
} = {}) => {
  const { Worker } = await import('bullmq')

  const worker = new Worker(
    QUEUE_NAMES.DISPUTE_RESOLVE,
    (job) => processDisputeResolutionJob(job, { logger }),
    {
      connection,
      concurrency: 2,
      ...EXECUTION_JOB_DEFAULTS,
    },
  )

  worker.on('failed', (job, err) => {
    logger.error?.(`[dispute-worker] Job ${job?.id} failed: ${err.message}`)
  })

  logger.info?.('[dispute-worker] Dispute worker started')
  return worker
}

// ── Auto-start when run directly ───────────────────────────────────────────
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

if (isDirectRun) {
  createDisputeWorker().catch((err) => {
    console.error('Failed to start dispute worker:', err)
    process.exit(1)
  })
}
