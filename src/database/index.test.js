import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addSoftDeleteWhere, connectWithRetry, getPrismaClient } from './index.js'

const silentLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
}

test('getPrismaClient caches one client instance across calls', () => {
  class FakePrismaClient {
    static instances = 0

    constructor(options) {
      FakePrismaClient.instances += 1
      this.options = options
    }
  }

  const cache = {}
  const first = getPrismaClient({
    PrismaClient: FakePrismaClient,
    cache,
    cacheKey: '__testPrisma',
    env: { NODE_ENV: 'development' },
  })
  const second = getPrismaClient({
    PrismaClient: FakePrismaClient,
    cache,
    cacheKey: '__testPrisma',
    env: { NODE_ENV: 'development' },
  })

  assert.equal(first, second)
  assert.equal(FakePrismaClient.instances, 1)
  assert.deepEqual(first.options.log, ['query', 'error', 'warn'])
})

test('connectWithRetry retries transient connection failures with exponential backoff', async () => {
  let attempts = 0
  const waits = []
  const client = {
    $connect: async () => {
      attempts += 1
      if (attempts < 3) {
        throw new Error('database warming up')
      }
    },
  }

  await connectWithRetry(client, {
    retries: 3,
    baseDelayMs: 25,
    logger: silentLogger,
    sleep: async (ms) => {
      waits.push(ms)
    },
  })

  assert.equal(attempts, 3)
  assert.deepEqual(waits, [25, 50])
})

test('connectWithRetry throws the last connection error after max retries', async () => {
  let attempts = 0
  const client = {
    $connect: async () => {
      attempts += 1
      throw new Error(`failure ${attempts}`)
    },
  }

  await assert.rejects(
    () =>
      connectWithRetry(client, {
        retries: 2,
        baseDelayMs: 1,
        logger: silentLogger,
        sleep: async () => {},
      }),
    /failure 2/,
  )
  assert.equal(attempts, 2)
})

test('addSoftDeleteWhere injects deletedAt null without overriding explicit filters', () => {
  assert.deepEqual(addSoftDeleteWhere({ where: { status: 'COMPLETED' } }), {
    where: { status: 'COMPLETED', deletedAt: null },
  })

  assert.deepEqual(addSoftDeleteWhere({ where: { deletedAt: { not: null } } }), {
    where: { deletedAt: { not: null } },
  })
})
