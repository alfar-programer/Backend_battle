/**
 * PRD-05 — Cache Service
 *
 * Redis Sorted Set leaderboard operations with a PostgreSQL fallback.
 *
 * ADR-01 BOUNDARY: this file MUST NOT import Socket.IO or BullMQ.
 * The consistency model for the leaderboard is *eventually consistent*
 * (workers update Redis after rating changes).
 *
 * Redis keys:
 *   leaderboard:global           — all-time global leaderboard
 *   leaderboard:season:{id}      — per-season sorted set
 */

// ─── Key helpers ─────────────────────────────────────────────────────────────

export const LEADERBOARD_KEYS = {
  GLOBAL: 'leaderboard:global',
  season: (seasonId) => `leaderboard:season:${seasonId}`,
}

// ─── Write ───────────────────────────────────────────────────────────────────

/**
 * Upsert a player's rating in the global (and optionally seasonal) leaderboard.
 *
 * @param {{ redis: import('ioredis').Redis, userId: string, rating: number, seasonId?: string }} opts
 */
export const updateLeaderboard = async ({ redis, userId, rating, seasonId }) => {
  const pipeline = redis.pipeline()
  pipeline.zadd(LEADERBOARD_KEYS.GLOBAL, rating, userId)
  if (seasonId) {
    pipeline.zadd(LEADERBOARD_KEYS.season(seasonId), rating, userId)
  }
  await pipeline.exec()
}

// ─── Read (Redis) ────────────────────────────────────────────────────────────

/**
 * Return paginated leaderboard entries from Redis.
 *
 * @param {{ redis: import('ioredis').Redis, offset?: number, limit?: number, seasonId?: string }} opts
 * @returns {Promise<Array<{ userId: string, rating: number, rank: number }>>}
 */
export const getLeaderboard = async ({ redis, offset = 0, limit = 100, seasonId }) => {
  const key = seasonId ? LEADERBOARD_KEYS.season(seasonId) : LEADERBOARD_KEYS.GLOBAL

  // ZREVRANGE with scores: [member, score, member, score, ...]
  const raw = await redis.zrevrange(key, offset, offset + limit - 1, 'WITHSCORES')

  const entries = []
  for (let i = 0; i < raw.length; i += 2) {
    entries.push({
      userId: raw[i],
      rating: parseInt(raw[i + 1], 10),
      rank: offset + entries.length + 1,
    })
  }
  return entries
}

// ─── Read with PostgreSQL fallback ───────────────────────────────────────────

/**
 * Try Redis first; fall back to a PostgreSQL query if Redis is unavailable
 * or returns an empty set.
 *
 * @param {{
 *   redis: import('ioredis').Redis,
 *   prisma: import('@prisma/client').PrismaClient,
 *   offset?: number,
 *   limit?: number,
 *   seasonId?: string
 * }} opts
 * @returns {Promise<{ entries: Array<{ userId: string, rating: number, rank: number }>, source: 'redis' | 'postgres' }>}
 */
export const getLeaderboardWithFallback = async ({
  redis,
  prisma,
  offset = 0,
  limit = 100,
  seasonId,
}) => {
  // ── Attempt Redis ──────────────────────────────────────────────────────────
  try {
    const entries = await getLeaderboard({ redis, offset, limit, seasonId })
    if (entries.length > 0) {
      return { entries, source: 'redis' }
    }
    // Redis returned empty — fall through to PostgreSQL
  } catch (_err) {
    // Redis unavailable — fall through to PostgreSQL
  }

  // ── PostgreSQL fallback ───────────────────────────────────────────────────
  const users = await prisma.user.findMany({
    where: { isActive: true, deletedAt: null },
    orderBy: { rating: 'desc' },
    skip: offset,
    take: limit,
    select: { id: true, rating: true, username: true, avatarUrl: true },
  })

  const entries = users.map((u, idx) => ({
    userId: u.id,
    username: u.username,
    avatarUrl: u.avatarUrl,
    rating: u.rating,
    rank: offset + idx + 1,
  }))

  return { entries, source: 'postgres' }
}

// ─── Season rollover ─────────────────────────────────────────────────────────

/**
 * Seed a new season sorted set by copying the top 1000 players from the
 * global leaderboard.  Should be called once at season start.
 *
 * @param {{ redis: import('ioredis').Redis, seasonId: string }} opts
 */
export const seedSeasonLeaderboard = async ({ redis, seasonId }) => {
  const top1000 = await redis.zrevrange(LEADERBOARD_KEYS.GLOBAL, 0, 999, 'WITHSCORES')
  if (top1000.length === 0) return

  const key = LEADERBOARD_KEYS.season(seasonId)
  const pipeline = redis.pipeline()
  for (let i = 0; i < top1000.length; i += 2) {
    pipeline.zadd(key, parseInt(top1000[i + 1], 10), top1000[i])
  }
  await pipeline.exec()
}
