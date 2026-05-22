import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const schema = readFileSync(new URL('./schema.prisma', import.meta.url), 'utf8')

const getModelBlock = (modelName) => {
  const match = schema.match(new RegExp(`model ${modelName} \\{([\\s\\S]*?)\\n\\}`))
  assert.ok(match, `Expected Prisma model ${modelName} to exist`)
  return match[1]
}

test('soft-delete fields exist on all PRD-01 retained models', () => {
  for (const model of ['User', 'Battle', 'Submission', 'Problem']) {
    assert.match(getModelBlock(model), /deletedAt\s+DateTime\?/)
  }
})

test('Submission stores object storage references while preserving migration rollback code column', () => {
  const submission = getModelBlock('Submission')

  assert.match(submission, /submissionKey\s+String\?/)
  assert.match(submission, /submissionBucket\s+String\?/)
  assert.match(submission, /code\s+String\?/)
})

test('critical query paths have composite indexes from PRD-01', () => {
  assert.match(
    getModelBlock('Battle'),
    /@@index\(\[status,\s*player1Id,\s*player2Id,\s*createdAt\]\)/,
  )
  assert.match(
    getModelBlock('Submission'),
    /@@index\(\[battleId,\s*userId,\s*status,\s*createdAt\]\)/,
  )
  assert.match(getModelBlock('Problem'), /@@index\(\[difficulty,\s*isActive\]\)/)
  assert.match(getModelBlock('Rank'), /@@index\(\[rating,\s*season\]\)/)
  assert.match(getModelBlock('Rank'), /@@unique\(\[userId,\s*season\]\)/)
})
