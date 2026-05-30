import { createBullMQConnection } from './connection.js'

// Queue names — single source of truth
export const QUEUE_NAMES = {
  SUBMISSION_EXECUTE: 'submission.execute',
  SUBMISSION_CALLBACK: 'submission.callback',
  SUBMISSION_VERIFY: 'submission.verify',
  SUBMISSION_DLQ: 'submission.dlq',
  RATING_CALCULATE: 'rating.calculate',
  DISPUTE_RESOLVE: 'dispute.resolve',
  MATCHMAKING_PROCESS: 'matchmaking.process',
}

// Default job options shared by execution queues
export const EXECUTION_JOB_DEFAULTS = {
  attempts: 3,
  backoff: {
    type: 'exponential',
    delay: 1000, // 1s → 4s → 16s
  },
  removeOnComplete: false, // Keep until explicitly acknowledged
  removeOnFail: false,     // Keep for DLQ inspection
}

let _queues = null

/**
 * Lazily initialize and return all BullMQ Queue instances.
 * Calling this multiple times returns the same instances (singleton).
 *
 * @returns {Promise<{ execute: Queue, callback: Queue, verify: Queue, dlq: Queue }>}
 */
export const getQueues = async () => {
  if (_queues) return _queues

  const { Queue } = await import('bullmq')
  const connection = createBullMQConnection()

  const makeQueue = (name) =>
    new Queue(name, {
      connection,
      defaultJobOptions: EXECUTION_JOB_DEFAULTS,
    })

  _queues = {
    execute: makeQueue(QUEUE_NAMES.SUBMISSION_EXECUTE),
    callback: makeQueue(QUEUE_NAMES.SUBMISSION_CALLBACK),
    verify: makeQueue(QUEUE_NAMES.SUBMISSION_VERIFY),
    dlq: makeQueue(QUEUE_NAMES.SUBMISSION_DLQ),
    rating: makeQueue(QUEUE_NAMES.RATING_CALCULATE),
    dispute: makeQueue(QUEUE_NAMES.DISPUTE_RESOLVE),
    matchmaking: makeQueue(QUEUE_NAMES.MATCHMAKING_PROCESS),
  }

  return _queues
}

/**
 * Enqueue a submission execution job.
 *
 * @param {{ submissionId: string, battleId: string, userId: string, problemId: string, submissionKey: string, language: string }} jobData
 * @returns {Promise<Job>}
 */
export const enqueueSubmissionExecution = async (jobData) => {
  const { execute } = await getQueues()
  return execute.add('execute-submission', jobData, {
    jobId: `exec:${jobData.submissionId}`, // Deduplicate by submissionId
    ...EXECUTION_JOB_DEFAULTS,
  })
}

/**
 * Enqueue a domain event for the Realtime Gateway to consume.
 *
 * @param {string} eventName — e.g. 'submission.executed'
 * @param {object} payload
 * @returns {Promise<Job>}
 */
export const enqueueRealtimeEvent = async (eventName, payload) => {
  const { callback } = await getQueues()
  return callback.add(eventName, payload, { removeOnComplete: true })
}

/**
 * Enqueue a rating calculation job.
 *
 * @param {{ battleId: string, player1Id: string, player2Id: string, winnerId: string | null }} jobData
 * @returns {Promise<Job>}
 */
export const enqueueRatingCalculation = async (jobData) => {
  const { rating } = await getQueues()
  return rating.add('calculate-rating', jobData, {
    jobId: `rating:${jobData.battleId}`,
    ...EXECUTION_JOB_DEFAULTS,
  })
}

/**
 * Enqueue a dispute resolution job.
 *
 * @param {{ battleId: string, winnerId: string | null, adminReason: string }} jobData
 * @returns {Promise<Job>}
 */
export const enqueueDisputeResolve = async (jobData) => {
  const { dispute } = await getQueues()
  return dispute.add('resolve-dispute', jobData, {
    jobId: `dispute:${jobData.battleId}`,
    ...EXECUTION_JOB_DEFAULTS,
  })
}

/**
 * Enqueue a matchmaking process job.
 *
 * @param {{ player1Id: string, player2Id: string }} jobData
 * @returns {Promise<Job>}
 */
export const enqueueMatchmakingProcess = async (jobData) => {
  const { matchmaking } = await getQueues()
  return matchmaking.add('process-match', jobData, {
    ...EXECUTION_JOB_DEFAULTS,
  })
}
