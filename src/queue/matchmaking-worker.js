/**
 * PRD-05 — Matchmaking Worker
 *
 * Consumes jobs from `matchmaking.process` queue.
 * Handles battle creation and problem assignment after a match is found.
 * Also contains logic for matchmaking timeouts.
 *
 * ADR-01 BOUNDARY RULE:
 *   This file MUST NOT import Socket.IO or emit directly to clients.
 */
import { pathToFileURL } from 'node:url'
import prisma from '../database/index.js'
import { createBullMQConnection } from './connection.js'
import {
  QUEUE_NAMES,
  EXECUTION_JOB_DEFAULTS,
  enqueueRealtimeEvent,
} from './queues.js'

/**
 * Processor for `process-match` jobs.
 *
 * @param {import('bullmq').Job} job
 * @param {{ prisma, logger }} deps
 */
export const processMatchJob = async (
  job,
  { prisma: prismaClient = prisma, logger = console } = {},
) => {
  const { player1Id, player2Id, type = 'RANKED' } = job.data

  logger.info?.(`[match-worker] Creating battle for ${player1Id} and ${player2Id}`)

  try {
    // 1. Pick a random problem (simplified for now)
    // In a more robust system, we'd pick a problem based on rating range or tags.
    const problems = await prismaClient.problem.findMany({
      where: { isActive: true, deletedAt: null },
      take: 20 // Get a sample
    })

    if (problems.length === 0) {
      throw new Error('No active problems available for matchmaking')
    }

    const problem = problems[Math.floor(Math.random() * problems.length)]

    // 2. Create the battle in a transaction
    const battle = await prismaClient.$transaction(async (tx) => {
      const b = await tx.battle.create({
        data: {
          type,
          status: 'IN_PROGRESS', // Match found, start immediately
          player1Id,
          player2Id,
          startedAt: new Date(),
          duration: 1800, // 30 minutes default
        }
      })

      await tx.battleProblem.create({
        data: {
          battleId: b.id,
          problemId: problem.id,
          order: 1
        }
      })

      return b
    })

    // 3. Emit matchmaking.found domain event
    await enqueueRealtimeEvent('matchmaking.found', {
      battleId: battle.id,
      player1Id,
      player2Id,
      problemId: problem.id
    })

    logger.info?.(`[match-worker] Battle ${battle.id} created successfully`)
    return { battleId: battle.id }
  } catch (err) {
    logger.error?.(`[match-worker] Failed to create battle: ${err.message}`)
    throw err
  }
}

/**
 * Logic to process matchmaking timeouts.
 * This can be called by a cron job or a specialized worker.
 *
 * @param {{ redis, prisma, logger }} deps
 */
export const processMatchmakingTimeouts = async ({
  redis,
  prisma: prismaClient = prisma,
  logger = console
}) => {
  const { findTimedOutPlayers, removeTimedOutPlayers } = await import('../services/matchmaking.service.js')

  const timedOutUserIds = await findTimedOutPlayers({ redis })

  if (timedOutUserIds.length === 0) return

  logger.info?.(`[match-worker] Timing out ${timedOutUserIds.length} players`)

  await removeTimedOutPlayers({ redis, userIds: timedOutUserIds })

  for (const userId of timedOutUserIds) {
    await enqueueRealtimeEvent('matchmaking.timeout', { userId })
  }
}

/**
 * Start the matchmaking worker.
 */
export const createMatchmakingWorker = async ({
  connection = createBullMQConnection(),
  logger = console,
} = {}) => {
  const { Worker } = await import('bullmq')

  const worker = new Worker(
    QUEUE_NAMES.MATCHMAKING_PROCESS,
    (job) => processMatchJob(job, { logger }),
    {
      connection,
      concurrency: 5,
      ...EXECUTION_JOB_DEFAULTS,
    },
  )

  worker.on('failed', (job, err) => {
    logger.error?.(`[match-worker] Job ${job?.id} failed: ${err.message}`)
  })

  logger.info?.('[match-worker] Matchmaking worker started')
  return worker
}

// ── Auto-start when run directly ───────────────────────────────────────────
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

if (isDirectRun) {
  createMatchmakingWorker().catch((err) => {
    console.error('Failed to start matchmaking worker:', err)
    process.exit(1)
  })
}
