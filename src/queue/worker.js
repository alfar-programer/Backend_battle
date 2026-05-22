import { pathToFileURL } from 'node:url'
import { config } from '../config/app.js'
import prisma from '../database/index.js'

export const CLEANUP_QUEUE_NAME = 'cleanup'
export const HARD_PURGE_JOB_NAME = 'hard-purge-soft-deleted'
export const SOFT_DELETE_MODELS = ['user', 'battle', 'submission', 'problem']

export const getHardPurgeCutoff = ({ now = new Date(), graceDays = 30 } = {}) =>
  new Date(now.getTime() - graceDays * 24 * 60 * 60 * 1000)

export const hardPurgeSoftDeletedRecords = async ({
  prisma: prismaClient = prisma,
  now = new Date(),
  graceDays = 30,
} = {}) => {
  const cutoff = getHardPurgeCutoff({ now, graceDays })
  const result = {}

  for (const model of SOFT_DELETE_MODELS) {
    const deletion = await prismaClient[model].deleteMany({
      where: { deletedAt: { lt: cutoff } },
    })
    result[model] = deletion.count
  }

  return result
}

export const createRedisConnectionOptions = (redisUrl = config.redis.url) => {
  if (!redisUrl) {
    throw new Error('REDIS_URL is required to start queue workers')
  }

  const parsedUrl = new URL(redisUrl)

  return {
    host: parsedUrl.hostname,
    port: Number.parseInt(parsedUrl.port, 10) || 6379,
    username: parsedUrl.username || undefined,
    password: parsedUrl.password || undefined,
    tls: parsedUrl.protocol === 'rediss:' ? {} : undefined,
  }
}

export const createCleanupWorker = async ({
  connection = createRedisConnectionOptions(),
  prisma: prismaClient = prisma,
  queueName = CLEANUP_QUEUE_NAME,
  logger = console,
} = {}) => {
  const { Worker } = await import('bullmq')

  return new Worker(
    queueName,
    async (job) => {
      if (job.name !== HARD_PURGE_JOB_NAME) {
        throw new Error(`Unsupported cleanup job: ${job.name}`)
      }

      return hardPurgeSoftDeletedRecords({
        prisma: prismaClient,
        graceDays: job.data?.graceDays ?? 30,
      })
    },
    {
      connection,
      concurrency: 1,
      limiter: { max: 1, duration: 1000 },
    },
  ).on('failed', (job, error) => {
    logger.error?.(`Cleanup job ${job?.id ?? 'unknown'} failed: ${error.message}`)
  })
}

const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href

if (isDirectRun) {
  createCleanupWorker().catch((error) => {
    console.error('Failed to start cleanup worker:', error)
    process.exit(1)
  })
}
