/**
 * PRD-04 — Code Execution Worker
 *
 * Consumes jobs from `submission.execute` queue.
 *
 * ADR-01 BOUNDARY RULE:
 *   This file MUST NOT import Socket.IO or emit directly to clients.
 *   All client notifications go through BullMQ domain events consumed by
 *   the Realtime Gateway (sockets/index.js).
 */
import { pathToFileURL } from 'node:url'
import prisma from '../database/index.js'
import { storageService } from '../services/storage.service.js'
import { executionService, getLanguageId } from '../services/execution.service.js'
import { createBullMQConnection } from './connection.js'
import {
  QUEUE_NAMES,
  EXECUTION_JOB_DEFAULTS,
  enqueueRealtimeEvent,
} from './queues.js'

// Judge0 status IDs
const JUDGE0_STATUS = {
  IN_QUEUE: 1,
  PROCESSING: 2,
  ACCEPTED: 3,
  WRONG_ANSWER: 4,
  TIME_LIMIT_EXCEEDED: 5,
  COMPILATION_ERROR: 6,
  RUNTIME_ERROR_SIGSEGV: 7,
  RUNTIME_ERROR_SIGXFSZ: 8,
  RUNTIME_ERROR_SIGFPE: 9,
  RUNTIME_ERROR_SIGABRT: 10,
  RUNTIME_ERROR_NZEC: 11,
  RUNTIME_ERROR_OTHER: 12,
  INTERNAL_ERROR: 13,
  EXEC_FORMAT_ERROR: 14,
}

/**
 * Maps a Judge0 status ID to the Prisma SubmissionStatus enum value.
 * @param {number} statusId
 * @returns {string}
 */
const mapJudge0Status = (statusId) => {
  switch (statusId) {
    case JUDGE0_STATUS.ACCEPTED:
      return 'ACCEPTED'
    case JUDGE0_STATUS.WRONG_ANSWER:
      return 'WRONG_ANSWER'
    case JUDGE0_STATUS.TIME_LIMIT_EXCEEDED:
      return 'TIME_LIMIT_EXCEEDED'
    case JUDGE0_STATUS.COMPILATION_ERROR:
      return 'COMPILATION_ERROR'
    case JUDGE0_STATUS.RUNTIME_ERROR_SIGSEGV:
    case JUDGE0_STATUS.RUNTIME_ERROR_SIGXFSZ:
    case JUDGE0_STATUS.RUNTIME_ERROR_SIGFPE:
    case JUDGE0_STATUS.RUNTIME_ERROR_SIGABRT:
    case JUDGE0_STATUS.RUNTIME_ERROR_NZEC:
    case JUDGE0_STATUS.RUNTIME_ERROR_OTHER:
    case JUDGE0_STATUS.EXEC_FORMAT_ERROR:
      return 'RUNTIME_ERROR'
    default:
      return 'RUNTIME_ERROR'
  }
}

/**
 * Processor for a single `execution-submission` job.
 * Exported for unit-test injection.
 *
 * @param {import('bullmq').Job} job
 * @param {{ prisma, storageService, executionService, logger }} deps
 */
export const processExecutionJob = async (
  job,
  {
    prisma: prismaClient = prisma,
    storage = storageService,
    execution = executionService,
    logger = console,
  } = {},
) => {
  const { submissionId, battleId, userId, submissionKey, language } = job.data

  logger.info?.(`[exec-worker] Starting job ${job.id} | submission=${submissionId}`)

  // ── Step 1: Mark as UPLOADING ──────────────────────────────────────────────
  await prismaClient.submission.update({
    where: { id: submissionId },
    data: { status: 'UPLOADING' },
  })

  // ── Step 2: Download source code from S3 ──────────────────────────────────
  let sourceCode
  try {
    sourceCode = await storage.downloadSubmissionCode({ key: submissionKey })
  } catch (err) {
    logger.error?.(`[exec-worker] S3 fetch failed for ${submissionId}: ${err.message}`)
    throw err // BullMQ will retry
  }

  // ── Step 3: Call Judge0 REST API ───────────────────────────────────────────
  let judge0Token
  try {
    const languageId = getLanguageId(language)
    judge0Token = await execution.submitCode({ languageId, sourceCode })
  } catch (err) {
    logger.error?.(`[exec-worker] Judge0 submit failed for ${submissionId}: ${err.message}`)
    throw err
  }

  // ── Step 4: Mark as RUNNING, persist Judge0 token ─────────────────────────
  await prismaClient.submission.update({
    where: { id: submissionId },
    data: { status: 'RUNNING', judge0Token },
  })

  // ── Step 5: Emit domain event → Realtime Gateway → submission:status ───────
  await enqueueRealtimeEvent('submission.executing', {
    submissionId,
    battleId,
    userId,
    status: 'RUNNING',
  })

  logger.info?.(`[exec-worker] Job ${job.id} handed off to Judge0 (token=${judge0Token}). Awaiting webhook.`)

  // The webhook handler (modules/webhooks/judge0.webhook.js) handles the
  // Judge0 callback and emits the final `submission.executed` domain event.
  return { submissionId, judge0Token }
}

/**
 * Polling fallback processor.
 * Checks Judge0 for submissions stuck in RUNNING for > 30s.
 */
export const processVerifyJob = async (
  job,
  {
    prisma: prismaClient = prisma,
    execution = executionService,
    logger = console,
  } = {},
) => {
  const thirtySecondsAgo = new Date(Date.now() - 30_000)

  const stuckSubmissions = await prismaClient.submission.findMany({
    where: {
      status: 'RUNNING',
      judge0Token: { not: null },
      processedAt: null,
      updatedAt: { lt: thirtySecondsAgo },
    },
    take: 20,
  })

  logger.info?.(`[verify-worker] Checking ${stuckSubmissions.length} stuck submissions`)

  for (const sub of stuckSubmissions) {
    try {
      const result = await execution.getSubmission(sub.judge0Token)

      // If still processing, skip
      if (result.statusId <= JUDGE0_STATUS.PROCESSING) continue

      const finalStatus = mapJudge0Status(result.statusId)

      await prismaClient.submission.update({
        where: { id: sub.id },
        data: {
          status: finalStatus,
          executionTime: result.time ? Math.round(result.time * 1000) : null,
          memoryUsed: result.memory,
          processedAt: new Date(),
        },
      })

      await enqueueRealtimeEvent('submission.executed', {
        submissionId: sub.id,
        battleId: sub.battleId,
        userId: sub.userId,
        verdict: finalStatus,
        executionTime: result.time,
        memory: result.memory,
        stdout: result.stdout,
        stderr: result.stderr ?? result.compileOutput,
      })
    } catch (err) {
      logger.error?.(`[verify-worker] Poll failed for ${sub.id}: ${err.message}`)
    }
  }
}

/**
 * Start the execution and verify workers.
 * Returns the worker instances for graceful shutdown.
 *
 * @param {{ connection?, logger? }} opts
 * @returns {Promise<{ executionWorker: Worker, verifyWorker: Worker }>}
 */
export const createExecutionWorkers = async ({
  connection = createBullMQConnection(),
  logger = console,
} = {}) => {
  const { Worker } = await import('bullmq')

  const executionWorker = new Worker(
    QUEUE_NAMES.SUBMISSION_EXECUTE,
    (job) => processExecutionJob(job, { logger }),
    {
      connection,
      concurrency: 5,
      stalledInterval: 30_000,
      ...EXECUTION_JOB_DEFAULTS,
    },
  )

  executionWorker.on('failed', async (job, err) => {
    logger.error?.(`[exec-worker] Job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`)

    // Move to DLQ after all retries exhausted
    if (job && job.attemptsMade >= (job.opts?.attempts ?? 3)) {
      const { dlq } = await import('./queues.js').then((m) => m.getQueues())
      await dlq.add('failed-submission', job.data, { removeOnComplete: true })

      // Notify Realtime Gateway of permanent failure
      await enqueueRealtimeEvent('submission.failed', {
        submissionId: job.data?.submissionId,
        battleId: job.data?.battleId,
        userId: job.data?.userId,
        error: err.message,
        stage: 'execution',
      })

      // Update DB status to CANCELLED
      if (job.data?.submissionId) {
        await prisma.submission.update({
          where: { id: job.data.submissionId },
          data: { status: 'CANCELLED' },
        }).catch(() => {}) // Best-effort
      }
    }
  })

  // Polling fallback worker — runs on cron every 30s
  const verifyWorker = new Worker(
    QUEUE_NAMES.SUBMISSION_VERIFY,
    (job) => processVerifyJob(job, { logger }),
    { connection, concurrency: 1 },
  )

  verifyWorker.on('failed', (job, err) => {
    logger.error?.(`[verify-worker] Job ${job?.id} failed: ${err.message}`)
  })

  logger.info?.('[exec-worker] Execution workers started')
  return { executionWorker, verifyWorker }
}

// ── Auto-start when run directly ───────────────────────────────────────────
const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

if (isDirectRun) {
  createExecutionWorkers().catch((err) => {
    console.error('Failed to start execution workers:', err)
    process.exit(1)
  })
}
