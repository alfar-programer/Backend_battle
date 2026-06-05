/**
 * sockets/chat.js
 *
 * /chat namespace — message send, receive, history, typing.
 *
 * PRD-06 §R7:
 *   - Message persistence: Redis Sorted Set `chat:{battleId}`
 *     score = timestamp, member = JSON { userId, message, timestamp }
 *   - FIFO cap: 1000 messages per room (ZREMRANGEBYRANK … 0 -1001)
 *   - Rate limit: 10 messages/min per user (sliding window in Redis)
 *   - chat:rate-limited event emitted when limit exceeded (never silent drop)
 *   - History: paginated via offset/limit from the sorted set
 *
 * ADR-01 BOUNDARY: no direct DB access — chat is eventually consistent and
 * Redis is the source of truth for in-room history.
 */

import { SOCKET_EVENTS }                   from '@devarena/constants'
import { joinUserRoom, envelope }           from './rooms.js'
import { createBullMQConnection }          from '../queue/connection.js'
import Redis                               from 'ioredis'

// ─── Redis ──────────────────────────────────────────────────────────────────────

let _redis = null
const getRedis = () => {
  if (!_redis) _redis = new Redis(createBullMQConnection())
  return _redis
}

// ─── Config ─────────────────────────────────────────────────────────────────────

const CHAT_RATE_LIMIT_WINDOW_SECONDS = 60           // 1-minute sliding window
const CHAT_RATE_LIMIT_MAX            = 10           // max messages per window
const CHAT_MAX_HISTORY_PER_ROOM      = 1000         // FIFO cap
const CHAT_HISTORY_DEFAULT_LIMIT     = 50

// ─── Redis Key Helpers ──────────────────────────────────────────────────────────

const chatRoomKey    = (battleId) => `chat:${battleId}`
const rateLimitKey   = (userId)   => `chat:ratelimit:${userId}`

// ─── Namespace Bootstrap ────────────────────────────────────────────────────────

/**
 * Attach all /chat namespace connection logic.
 *
 * @param {import('socket.io').Namespace} chatNs
 */
export const registerChatNamespace = (chatNs) => {
  chatNs.on(SOCKET_EVENTS.CONNECTION, (socket) => {
    // Optional auth: socket.userId may be null for guests
    joinUserRoom(socket)

    _registerSendHandler(socket)
    _registerHistoryHandler(socket)
    _registerTypingHandler(socket)
  })
}

// ─── Message Send ───────────────────────────────────────────────────────────────

/**
 * chat:send
 * Payload: { room: string, message: string }
 *
 * Persists to Redis sorted set (FIFO-capped at 1000), broadcasts chat:receive,
 * and responds to the sender with chat:rate-limited when quota is exceeded.
 */
const _registerSendHandler = (socket) => {
  socket.on(SOCKET_EVENTS.CHAT_SEND, async ({ room, message } = {}) => {
    // Guests cannot send messages
    if (!socket.userId) {
      return socket.emit(SOCKET_EVENTS.ERROR, { code: 'AUTH_REQUIRED', message: 'Login required to send messages' })
    }

    if (!room || !message || typeof message !== 'string') {
      return socket.emit(SOCKET_EVENTS.ERROR, { code: 'INVALID_PAYLOAD', message: 'room and message are required' })
    }

    const trimmed = message.trim().slice(0, 500) // hard cap at 500 chars
    if (!trimmed) return

    const redis = getRedis()

    // ── Rate limiting (sliding window) ──────────────────────────────────────
    const rlKey   = rateLimitKey(socket.userId)
    const now     = Math.floor(Date.now() / 1000)
    const windowStart = now - CHAT_RATE_LIMIT_WINDOW_SECONDS

    // Remove entries outside the window, then count the remainder
    await redis.zremrangebyscore(rlKey, '-inf', windowStart)
    const count = await redis.zcard(rlKey)

    if (count >= CHAT_RATE_LIMIT_MAX) {
      return socket.emit(SOCKET_EVENTS.CHAT_RATE_LIMITED, envelope(
        SOCKET_EVENTS.CHAT_RATE_LIMITED,
        {
          room,
          retryAfter: CHAT_RATE_LIMIT_WINDOW_SECONDS,
          message:    `Rate limit: ${CHAT_RATE_LIMIT_MAX} messages per ${CHAT_RATE_LIMIT_WINDOW_SECONDS}s`,
        },
      ))
    }

    // Record this message in the sliding window
    await redis.zadd(rlKey, now, `${now}:${Math.random()}`)
    await redis.expire(rlKey, CHAT_RATE_LIMIT_WINDOW_SECONDS + 5)

    // ── Persist to sorted set ────────────────────────────────────────────────
    const ts      = Date.now()
    const payload = JSON.stringify({ userId: socket.userId, message: trimmed, timestamp: ts })
    const roomKey = chatRoomKey(room)

    await redis.zadd(roomKey, ts, payload)
    // FIFO eviction: keep only the newest 1000 messages
    await redis.zremrangebyrank(roomKey, 0, -(CHAT_MAX_HISTORY_PER_ROOM + 1))
    // Expire room key after 90 days (ADR-01 data retention)
    await redis.expire(roomKey, 60 * 60 * 24 * 90)

    // ── Broadcast to room (including sender) ────────────────────────────────
    socket.nsp.to(`battle:${room}`).emit(SOCKET_EVENTS.CHAT_RECEIVE,
      envelope(SOCKET_EVENTS.CHAT_RECEIVE, {
        room,
        userId:    socket.userId,
        message:   trimmed,
        timestamp: ts,
      })
    )
  })
}

// ─── History ────────────────────────────────────────────────────────────────────

/**
 * chat:history
 * Payload: { room: string, offset?: number, limit?: number }
 * Response: chat:history event with paginated messages array
 */
const _registerHistoryHandler = (socket) => {
  socket.on(SOCKET_EVENTS.CHAT_HISTORY, async ({ room, offset = 0, limit = CHAT_HISTORY_DEFAULT_LIMIT } = {}) => {
    if (!room) {
      return socket.emit(SOCKET_EVENTS.ERROR, { code: 'INVALID_PAYLOAD', message: 'room is required' })
    }

    const safeLimit  = Math.min(limit, 100)
    const safeOffset = Math.max(offset, 0)

    try {
      const redis   = getRedis()
      const roomKey = chatRoomKey(room)

      // Read newest-first: ZREVRANGE from the tail
      const start = safeOffset
      const end   = safeOffset + safeLimit - 1
      const raw   = await redis.zrevrange(roomKey, start, end)

      const messages = raw.map((entry) => {
        try   { return JSON.parse(entry) }
        catch { return null }
      }).filter(Boolean).reverse() // re-order chronologically

      socket.emit(SOCKET_EVENTS.CHAT_HISTORY, envelope(
        SOCKET_EVENTS.CHAT_HISTORY,
        { room, messages, offset: safeOffset, limit: safeLimit },
      ))
    } catch (err) {
      socket.emit(SOCKET_EVENTS.ERROR, { code: 'HISTORY_FETCH_FAILED', message: 'Failed to load chat history' })
    }
  })
}

// ─── Typing Indicator ───────────────────────────────────────────────────────────

/**
 * chat:typing
 * Payload: { room: string }
 * Relays to room except sender — no persistence, fire-and-forget.
 */
const _registerTypingHandler = (socket) => {
  socket.on(SOCKET_EVENTS.CHAT_TYPING, ({ room } = {}) => {
    if (!socket.userId || !room) return

    socket.to(`battle:${room}`).emit(SOCKET_EVENTS.CHAT_TYPING,
      envelope(SOCKET_EVENTS.CHAT_TYPING, {
        userId: socket.userId,
        room,
      })
    )
  })
}
