import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RatingSyncService, deriveTier } from './sync.service.js'

test('deriveTier maps ratings to configured competitive tiers', () => {
  assert.equal(deriveTier(0), 'Bronze')
  assert.equal(deriveTier(799), 'Bronze')
  assert.equal(deriveTier(800), 'Silver')
  assert.equal(deriveTier(1200), 'Gold')
  assert.equal(deriveTier(1600), 'Platinum')
  assert.equal(deriveTier(2000), 'Diamond')
  assert.equal(deriveTier(2400), 'Master')
})

test('RatingSyncService upserts rank from User.rating as source of truth', async () => {
  let upsertArgs
  const prisma = {
    user: {
      findUnique: async (args) => {
        assert.deepEqual(args, {
          where: { id: 'user-1' },
          select: { id: true, rating: true, deletedAt: true },
        })
        return { id: 'user-1', rating: 1610, deletedAt: null }
      },
    },
    rank: {
      upsert: async (args) => {
        upsertArgs = args
        return { id: 'rank-1', ...args.update }
      },
    },
  }

  const service = new RatingSyncService({ prisma, getCurrentSeason: () => 3 })
  const result = await service.syncUserRank('user-1')

  assert.deepEqual(upsertArgs, {
    where: { userId_season: { userId: 'user-1', season: 3 } },
    create: {
      userId: 'user-1',
      season: 3,
      rating: 1610,
      tier: 'Platinum',
    },
    update: {
      rating: 1610,
      tier: 'Platinum',
    },
  })
  assert.deepEqual(result, { id: 'rank-1', rating: 1610, tier: 'Platinum' })
})

test('RatingSyncService returns null for missing or soft-deleted users', async () => {
  const missingUserService = new RatingSyncService({
    prisma: {
      user: { findUnique: async () => null },
      rank: { upsert: async () => assert.fail('rank should not update') },
    },
  })
  const deletedUserService = new RatingSyncService({
    prisma: {
      user: { findUnique: async () => ({ id: 'u', rating: 1000, deletedAt: new Date() }) },
      rank: { upsert: async () => assert.fail('rank should not update') },
    },
  })

  assert.equal(await missingUserService.syncUserRank('missing'), null)
  assert.equal(await deletedUserService.syncUserRank('deleted'), null)
})
