import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getHardPurgeCutoff, hardPurgeSoftDeletedRecords } from './worker.js'

test('getHardPurgeCutoff returns the date before the retention grace period', () => {
  const now = new Date('2026-05-22T12:00:00.000Z')
  const cutoff = getHardPurgeCutoff({ now, graceDays: 30 })

  assert.equal(cutoff.toISOString(), '2026-04-22T12:00:00.000Z')
})

test('hardPurgeSoftDeletedRecords deletes old soft-deleted rows from all retained models', async () => {
  const calls = []
  const prisma = {}

  for (const model of ['user', 'battle', 'submission', 'problem']) {
    prisma[model] = {
      deleteMany: async (args) => {
        calls.push({ model, args })
        return { count: model.length }
      },
    }
  }

  const result = await hardPurgeSoftDeletedRecords({
    prisma,
    now: new Date('2026-05-22T12:00:00.000Z'),
    graceDays: 30,
  })

  assert.deepEqual(calls, [
    {
      model: 'user',
      args: { where: { deletedAt: { lt: new Date('2026-04-22T12:00:00.000Z') } } },
    },
    {
      model: 'battle',
      args: { where: { deletedAt: { lt: new Date('2026-04-22T12:00:00.000Z') } } },
    },
    {
      model: 'submission',
      args: { where: { deletedAt: { lt: new Date('2026-04-22T12:00:00.000Z') } } },
    },
    {
      model: 'problem',
      args: { where: { deletedAt: { lt: new Date('2026-04-22T12:00:00.000Z') } } },
    },
  ])
  assert.deepEqual(result, {
    user: 4,
    battle: 6,
    submission: 10,
    problem: 7,
  })
})
