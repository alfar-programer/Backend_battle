import test from 'node:test'
import assert from 'node:assert'
import * as matchmakingService from './matchmaking.service.js'

test('Matchmaking Service - getExpansionDelta', () => {
  const expansion = [[10, 50], [20, 100], [30, 200], [60, 400], [Infinity, Infinity]]
  
  assert.strictEqual(matchmakingService.getExpansionDelta(5, expansion), 50)
  assert.strictEqual(matchmakingService.getExpansionDelta(15, expansion), 100)
  assert.strictEqual(matchmakingService.getExpansionDelta(25, expansion), 200)
  assert.strictEqual(matchmakingService.getExpansionDelta(45, expansion), 400)
  assert.strictEqual(matchmakingService.getExpansionDelta(999, expansion), Infinity)
})

test('Matchmaking Service - checkMatchmakingBan (Mock)', async () => {
  const mockPrisma = {
    user: {
      findUnique: async () => ({ matchmakingBannedUntil: new Date(Date.now() + 3600000) })
    }
  }
  
  const ban = await matchmakingService.checkMatchmakingBan({ prisma: mockPrisma, userId: 'u1' })
  assert.ok(ban instanceof Date)
  assert.ok(ban.getTime() > Date.now())
})
