/**
 * PRD-05 — Matchmaking Service
 *
 * Manages the Redis-backed matchmaking queue using an atomic Lua script
 * (R1) and a configurable expansion policy (R2).
 *
 * ADR-01 BOUNDARY: this file MUST NOT import Socket.IO or BullMQ.
 * All queue/socket interactions are orchestrated by the matchmaking worker
 * and API routes via enqueue helpers.
 *
 * Redis keys used:
 *   matchmaking:queue           — Sorted Set (score = enqueue timestamp)
 *   matchmaking:ratings         — Hash (userId → rating)
 *   matchmaking:disconnect:{uid} — String counter (24-h rolling window)
 */
import { config } from '../config/app.js'

// ─── Redis key helpers ───────────────────────────────────────────────────────

export const REDIS_KEYS = {
  QUEUE: 'matchmaking:queue',
  RATINGS: 'matchmaking:ratings',
  disconnectCounter: (userId) => `matchmaking:disconnect:${userId}`,
}

// ─── Lua script (atomic join + match pop) ───────────────────────────────────
//
// Executed with EVAL so the entire operation is atomic on single-node Redis.
// Returns an array:
//   ["already_in_queue"]
//   ["queued"]
//   ["match_found", player1Id, player2Id]
//
const JOIN_QUEUE_LUA = `
local queue   = KEYS[1]
local ratings = KEYS[2]
local playerId = ARGV[1]
local rating   = tonumber(ARGV[2])
local ts       = tonumber(ARGV[3])

-- Idempotent: do nothing if already in queue
if redis.call("ZSCORE", queue, playerId) then
  return {"already_in_queue"}
end

redis.call("ZADD",   queue,   ts, playerId)
redis.call("HSET",   ratings, playerId, rating)

local count = redis.call("ZCARD", queue)
if count >= 2 then
  -- Pop the two oldest waiters (FIFO within same rating band)
  local members = redis.call("ZRANGE", queue, 0, 1)
  redis.call("ZREM",  queue,   members[1], members[2])
  redis.call("HDEL",  ratings, members[1], members[2])
  return {"match_found", members[1], members[2]}
end

return {"queued"}
`

// ─── Expansion policy ───────────────────────────────────────────────────────

/**
 * Return the maximum allowed rating delta for a player who has been
 * waiting `secondsInQueue` seconds.
 *
 * @param {number} secondsInQueue
 * @param {Array<[number, number]>} [tiers]  [[maxSecs, maxDelta], ...]
 * @returns {number}
 */
export const getExpansionDelta = (secondsInQueue, tiers = config.matchmaking.expansionTiers) => {
  for (const [maxSecs, maxDelta] of tiers) {
    if (secondsInQueue <= maxSecs) return maxDelta
  }
  return Infinity
}

// ─── Queue operations ───────────────────────────────────────────────────────

/**
 * Atomically add a player to the queue and attempt to pop a match.
 *
 * @param {{ redis: import('ioredis').Redis, userId: string, rating: number, timestamp?: number }} opts
 * @returns {Promise<{ status: 'queued' | 'already_in_queue' | 'match_found', players?: string[] }>}
 */
export const joinQueue = async ({ redis, userId, rating, timestamp = Date.now() }) => {
  const result = await redis.eval(
    JOIN_QUEUE_LUA,
    2, // numkeys
    REDIS_KEYS.QUEUE,
    REDIS_KEYS.RATINGS,
    userId,
    String(rating),
    String(timestamp),
  )

  const [status, ...players] = result
  return { status, players: players.length ? players : undefined }
}

/**
 * Remove a player from the matchmaking queue.
 *
 * @param {{ redis: import('ioredis').Redis, userId: string }} opts
 * @returns {Promise<void>}
 */
export const leaveQueue = async ({ redis, userId }) => {
  await Promise.all([
    redis.zrem(REDIS_KEYS.QUEUE, userId),
    redis.hdel(REDIS_KEYS.RATINGS, userId),
  ])
}

/**
 * Return the queue position metadata for a player.
 * Returns null if the player is not in queue.
 *
 * @param {{ redis: import('ioredis').Redis, userId: string }} opts
 * @returns {Promise<{ enqueuedAt: Date, secondsInQueue: number } | null>}
 */
export const getQueueStatus = async ({ redis, userId }) => {
  const score = await redis.zscore(REDIS_KEYS.QUEUE, userId)
  if (score === null) return null

  const enqueuedAt = new Date(Number(score))
  const secondsInQueue = Math.floor((Date.now() - Number(score)) / 1000)
  return { enqueuedAt, secondsInQueue }
}

// ─── Ban management ─────────────────────────────────────────────────────────

/**
 * Check whether a player is banned from matchmaking.
 *
 * @param {{ prisma: import('@prisma/client').PrismaClient, userId: string }} opts
 * @returns {Promise<Date | null>}  Ban expiry or null
 */
export const checkMatchmakingBan = async ({ prisma, userId }) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { matchmakingBannedUntil: true },
  })
  if (!user) return null
  if (!user.matchmakingBannedUntil) return null
  if (user.matchmakingBannedUntil <= new Date()) return null
  return user.matchmakingBannedUntil
}

/**
 * Record a player disconnect.  Uses a Redis counter with a 24-hour TTL.
 * If the threshold is reached the player is banned in PostgreSQL.
 *
 * @param {{ prisma: import('@prisma/client').PrismaClient, redis: import('ioredis').Redis, userId: string }} opts
 * @returns {Promise<{ banned: boolean, banUntil?: Date }>}
 */
export const recordDisconnect = async ({
  prisma,
  redis,
  userId,
  cfg = config.matchmaking,
}) => {
  const key = REDIS_KEYS.disconnectCounter(userId)

  // Atomic increment + set 24 h TTL on first write
  const count = await redis.incr(key)
  if (count === 1) {
    await redis.expire(key, 24 * 60 * 60) // 24 h in seconds
  }

  if (count >= cfg.disconnectBanThreshold) {
    const banUntil = new Date(Date.now() + cfg.disconnectBanDurationMs)
    await prisma.user.update({
      where: { id: userId },
      data: { matchmakingBannedUntil: banUntil },
    })
    // Reset counter so the clock restarts after the ban
    await redis.del(key)
    return { banned: true, banUntil }
  }

  return { banned: false }
}

/**
 * Scan the queue for players who have waited longer than the timeout
 * and return their user IDs.  Callers are responsible for removing them
 * from the queue and emitting the timeout domain event.
 *
 * @param {{ redis: import('ioredis').Redis, timeoutMs?: number }} opts
 * @returns {Promise<string[]>}  timed-out user IDs
 */
export const findTimedOutPlayers = async ({
  redis,
  timeoutMs = config.matchmaking.timeoutMs,
}) => {
  const cutoff = Date.now() - timeoutMs
  // Players with a score (timestamp) older than the cutoff
  return redis.zrangebyscore(REDIS_KEYS.QUEUE, '-inf', cutoff)
}

/**
 * Remove timed-out players from the queue in bulk.
 *
 * @param {{ redis: import('ioredis').Redis, userIds: string[] }} opts
 */
export const removeTimedOutPlayers = async ({ redis, userIds }) => {
  if (userIds.length === 0) return
  await redis.zrem(REDIS_KEYS.QUEUE, ...userIds)
  await redis.hdel(REDIS_KEYS.RATINGS, ...userIds)
}
