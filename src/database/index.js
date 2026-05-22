import pkg from '@prisma/client'
const { PrismaClient } = pkg

const PRISMA_GLOBAL_KEY = '__devarenaPrismaClient'
const READ_OPERATIONS = [
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
]
const SOFT_DELETE_MODEL_QUERIES = ['user', 'battle', 'submission', 'problem']

export const addSoftDeleteWhere = (args = {}) => {
  const where = { ...(args.where ?? {}) }

  if (!Object.prototype.hasOwnProperty.call(where, 'deletedAt')) {
    where.deletedAt = null
  }

  return { ...args, where }
}

const createSoftDeleteReadQueries = () =>
  Object.fromEntries(
    READ_OPERATIONS.map((operation) => [
      operation,
      ({ args, query }) => query(addSoftDeleteWhere(args)),
    ]),
  )

export const createSoftDeleteExtension = () => ({
  name: 'soft-delete-read-filter',
  query: Object.fromEntries(
    SOFT_DELETE_MODEL_QUERIES.map((model) => [model, createSoftDeleteReadQueries()]),
  ),
})

export const getPrismaLogLevels = (env = process.env) =>
  env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error']

export const getPrismaClient = ({
  PrismaClient: Client = PrismaClient,
  cache = globalThis,
  cacheKey = PRISMA_GLOBAL_KEY,
  env = process.env,
} = {}) => {
  if (!cache[cacheKey]) {
    const rawClient = new Client({
      log: getPrismaLogLevels(env),
    })

    cache[cacheKey] =
      typeof rawClient.$extends === 'function'
        ? rawClient.$extends(createSoftDeleteExtension())
        : rawClient
  }

  return cache[cacheKey]
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const connectWithRetry = async (
  client,
  { retries = 3, baseDelayMs = 250, logger = console, sleep: sleepFn = sleep } = {},
) => {
  let lastError

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await client.$connect()
      logger.info?.('Database connected successfully')
      return
    } catch (error) {
      lastError = error

      if (attempt === retries) {
        break
      }

      const delayMs = baseDelayMs * 2 ** (attempt - 1)
      logger.warn?.(
        `Database connection attempt ${attempt} failed: ${error.message}. Retrying in ${delayMs}ms`,
      )
      await sleepFn(delayMs)
    }
  }

  throw lastError
}

const prisma = getPrismaClient()

export const connectDatabase = async () => {
  try {
    await connectWithRetry(prisma)
  } catch (error) {
    console.error('Database connection failed:', error.message)
    process.exit(1)
  }
}

export const disconnectDatabase = async () => {
  await prisma.$disconnect()
}

export default prisma
