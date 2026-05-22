import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backfillInlineSubmissions } from './submission-backfill.service.js'

test('backfillInlineSubmissions uploads inline code and stores object references', async () => {
  const pages = [
    [
      {
        id: 'sub-1',
        battleId: 'battle-1',
        userId: 'user-1',
        problemId: 'problem-1',
        code: 'console.log(1)',
      },
      {
        id: 'sub-2',
        battleId: 'battle-2',
        userId: 'user-2',
        problemId: 'problem-2',
        code: 'console.log(2)',
      },
    ],
    [],
  ]
  const findManyCalls = []
  const updates = []
  const uploads = []
  const prisma = {
    submission: {
      findMany: async (args) => {
        findManyCalls.push(args)
        return pages.shift()
      },
      update: async (args) => {
        updates.push(args)
        return args.data
      },
    },
  }
  const storage = {
    uploadCodeSubmission: async (input) => {
      uploads.push(input)
      return { bucket: 'submission-bucket', key: `key-${input.battleId}` }
    },
  }

  const result = await backfillInlineSubmissions({ prisma, storage, batchSize: 2 })

  assert.deepEqual(findManyCalls[0], {
    where: { code: { not: null }, submissionKey: null, deletedAt: null },
    orderBy: { createdAt: 'asc' },
    take: 2,
    select: {
      id: true,
      battleId: true,
      userId: true,
      problemId: true,
      code: true,
    },
  })
  assert.deepEqual(uploads, [
    {
      battleId: 'battle-1',
      userId: 'user-1',
      problemId: 'problem-1',
      code: 'console.log(1)',
    },
    {
      battleId: 'battle-2',
      userId: 'user-2',
      problemId: 'problem-2',
      code: 'console.log(2)',
    },
  ])
  assert.deepEqual(updates, [
    {
      where: { id: 'sub-1' },
      data: { submissionBucket: 'submission-bucket', submissionKey: 'key-battle-1' },
    },
    {
      where: { id: 'sub-2' },
      data: { submissionBucket: 'submission-bucket', submissionKey: 'key-battle-2' },
    },
  ])
  assert.deepEqual(result, { scanned: 2, migrated: 2, failed: 0 })
})
