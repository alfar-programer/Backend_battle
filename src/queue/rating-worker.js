/**
 * PRD-05 — Rating Worker
 *
 * Consumes jobs from `rating.calculate` queue.
 *
 * ADR-01 BOUNDARY RULE:
 *   This file MUST NOT import Socket.IO or emit directly to clients.
 *   All client notifications go through BullMQ domain events consumed by
 *   the Realtime Gateway (sockets/index.js).
 */
import { pathToFileURL } from 'node:url'
import prisma from '../database/index.js'
import * as ratingService from '../services/rating.service.js'
import * as cacheService from '../services/cache.service.js'
import { createBullMQConnection } from './connection.js'
import {
  QUEUE_NAMES,
  EXECUTION_JOB_DEFAULTS,
  enqueueRealtimeEvent,
} from './queues.js'

/**
 * Processor for `calculate-rating` jobs.
 *
 * @param {import('bullmq').Job} job
 * @param {{ prisma, ratingService, cacheService, logger }} deps
 */
export const processRatingJob = async (
  job,
  {
    prisma: prismaClient = prisma,
    rating = ratingService,
    cache = cacheService,
    logger = console,
  } = {},
) => {
  const { battleId, player1Id, player2Id, winnerId } = job.data

  logger.info?.(`[rating-worker] Processing rating for battle ${battleId}`)

  try {
    // 1. Apply rating updates in DB
    const results = await rating.applyRatingUpdate({
      prisma: prismaClient,
      battleId,
      player1Id,
      player2Id,
      winnerId,
    })

    const { player1, player2 } = results

    // 2. Update Redis leaderboard
    const { createBullMQConnection } = await import('./connection.js')
    const { default: Redis } = await import('ioredis')
    // We need a redis connection for cacheService
    // In a real production setup, we'd reuse a singleton or pool.
    // For now, we'll create a targeted one or assume cacheService might handle its own if we refactored it.
    // Actually, cache.service.js expects a redis instance.
    const redisOptions = createBullMQConnection()
    const redis = new Redis(redisOptions)

    try {
      await Promise.all([
        cache.updateLeaderboard({ redis, userId: player1Id, rating: player1.newRating }),
        cache.updateLeaderboard({ redis, userId: player2Id, rating: player2.newRating }),
      ])
    } finally {
      await redis.quit()
    }

    // 3. Emit domain events for Realtime Gateway
    await Promise.all([
      enqueueRealtimeEvent('rating.updated', {
        userId: player1Id,
        battleId,
        oldRating: player1.oldRating,
        newRating: player1.newRating,
        delta: player1.delta,
      }),
      enqueueRealtimeEvent('rating.updated', {
        userId: player2Id,
        battleId,
        oldRating: player2.oldRating,
        newRating: player2.newRating,
        delta: player2.delta,
      }),
      enqueueRealtimeEvent('leaderboard.updated', {
        userId: player1Id,
        rating: player1.newRating,
      }),
      enqueueRealtimeEvent('leaderboard.updated', {
        userId: player2Id,
        rating: player2.newRating,
      }),
    ])

    logger.info?.(`[rating-worker] Successfully updated ratings for battle ${battleId}`)
    return results
  } catch (err) {
    logger.error?.(`[rating-worker] Failed to process rating for battle ${battleId}: ${err.message}`)
    throw err
  }
}

/**
 * Start the rating worker.
 */
export const createRatingWorker = async ({
  connection = createBullMQConnection(),
  logger = console,
} = {}) => {
  const { Worker } = await import('bullmq')

  const worker = new Worker(
    QUEUE_NAMES.RATING_CALCULATE,
    (job) => processRatingJob(job, { logger }),
    {
      connection,
      concurrency: 2,
      ...EXECUTION_JOB_DEFAULTS,
    },
  )

  worker.on('failed', (job, err) => {
    logger.error?.(`[rating-worker] Job ${job?.id} failed: ${err.message}`)
  })

  logger.info?.('[rating-worker] Rating worker started')
  return worker
}

// ── Auto-start when run directly ───────────────────────────────────────────
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

if (isDirectRun) {
  createRatingWorker().catch((err) => {
    console.error('Failed to start rating worker:', err)
    process.exit(1)
  })
}
