import assert from 'node:assert/strict'
import { test } from 'node:test'
import { StorageService, createSubmissionKey, streamToString } from './storage.service.js'

class FakeCommand {
  constructor(input) {
    this.input = input
  }
}

const fakeCommands = {
  PutObjectCommand: FakeCommand,
  GetObjectCommand: FakeCommand,
  DeleteObjectCommand: FakeCommand,
}

test('createSubmissionKey builds a safe deterministic submission object key', () => {
  const key = createSubmissionKey({
    battleId: 'battle/1',
    userId: 'user:2',
    problemId: 'problem.3',
    now: new Date('2026-05-22T10:11:12.123Z'),
  })

  assert.equal(key, 'submissions/battle_1/user_2/problem_3/2026-05-22T10-11-12-123Z.txt')
})

test('StorageService uploads code and returns the persisted bucket/key reference', async () => {
  const sent = []
  const service = new StorageService({
    bucket: 'submission-bucket',
    client: {
      send: async (command) => {
        sent.push(command)
        return {}
      },
    },
    commands: fakeCommands,
    now: () => new Date('2026-05-22T10:11:12.123Z'),
  })

  const result = await service.uploadCodeSubmission({
    battleId: 'battle-1',
    userId: 'user-2',
    problemId: 'problem-3',
    code: "console.log('ok')",
  })

  assert.deepEqual(result, {
    bucket: 'submission-bucket',
    key: 'submissions/battle-1/user-2/problem-3/2026-05-22T10-11-12-123Z.txt',
  })
  assert.deepEqual(sent[0].input, {
    Bucket: 'submission-bucket',
    Key: result.key,
    Body: "console.log('ok')",
    ContentType: 'text/plain; charset=utf-8',
  })
})

test('StorageService downloads and deletes submission code by bucket/key', async () => {
  const sent = []
  const service = new StorageService({
    bucket: 'submission-bucket',
    client: {
      send: async (command) => {
        sent.push(command)
        if (sent.length === 1) {
          return { Body: Buffer.from('stored code') }
        }
        return {}
      },
    },
    commands: fakeCommands,
  })

  const code = await service.downloadSubmissionCode({ key: 'submissions/k.txt' })
  await service.deleteSubmissionCode({ key: 'submissions/k.txt' })

  assert.equal(code, 'stored code')
  assert.deepEqual(
    sent.map((command) => command.input),
    [
      { Bucket: 'submission-bucket', Key: 'submissions/k.txt' },
      { Bucket: 'submission-bucket', Key: 'submissions/k.txt' },
    ],
  )
})

test('streamToString handles strings, buffers, Uint8Arrays, and async iterables', async () => {
  async function* chunks() {
    yield Buffer.from('a')
    yield Buffer.from('b')
  }

  assert.equal(await streamToString('plain'), 'plain')
  assert.equal(await streamToString(Buffer.from('buffer')), 'buffer')
  assert.equal(await streamToString(new Uint8Array(Buffer.from('typed'))), 'typed')
  assert.equal(await streamToString(chunks()), 'ab')
})
