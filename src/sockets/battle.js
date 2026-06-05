/**
 * sockets/battle.js
 *
 * /battle namespace — all game-state event handlers.
 *
 * PRD-06 requirements addressed:
 *   R1  — dedicated /battle namespace (isolated from chat)
 *   R2  — room-based O(1) emits via rooms.js helpers
 *   R3  — documented event schemas (see PRD-06 §R3)
 *   R4  — battle:resync handler for reconnection recovery
 *   R5  — every emitted payload includes versioned envelope
 *
 * ADR-01 BOUNDARY: this file MUST NOT write to PostgreSQL directly.
 * DB access for resync uses the existing Prisma singleton.
 */

import { SOCKET_EVENTS }            from '@devarena/constants'
import prisma                        from '../database/index.js'
import * as matchmakingService       from '../services/matchmaking.service.js'
import { joinUserRoom, emitToBattleExcept, envelope } from './rooms.js'
import { createBullMQConnection }    from '../queue/connection.js'
import Redis                         from 'ioredis'

// Lazy Redis connection (shared with the namespace's domain event consumer)
let _redis = null
const getRedis = () => {
  if (!_redis) _redis = new Redis(createBullMQConnection())
  return _redis
}

// ─── Namespace Bootstrap ────────────────────────────────────────────────────────

/**
 * Attach all /battle namespace connection logic.
 * Called once from sockets/index.js after namespace creation.
 *
 * @param {import('socket.io').Namespace} battleNs
 */
export const registerBattleNamespace = (battleNs) => {
  battleNs.on(SOCKET_EVENTS.CONNECTION, (socket) => {
    // R2: Join personal room immediately on connect
    joinUserRoom(socket)

    _registerCoreHandlers(socket, battleNs)
    _registerResyncHandler(socket)
    _registerDisconnectHandler(socket)
  })
}

// ─── Core Event Handlers ────────────────────────────────────────────────────────

const _registerCoreHandlers = (socket, battleNs) => {

  // ── battle:join ──────────────────────────────────────────────────────────────
  // Payload: { battleId: string }
  socket.on(SOCKET_EVENTS.JOIN_BATTLE, async ({ battleId } = {}) => {
    if (!battleId) {
      return socket.emit(SOCKET_EVENTS.BATTLE_ERROR, envelope(
        SOCKET_EVENTS.BATTLE_ERROR,
        { code: 'MISSING_BATTLE_ID', message: 'battleId is required' },
      ))
    }

    try {
      await socket.join(`battle:${battleId}`)

      // Notify other participants
      emitToBattleExcept(socket, battleId, SOCKET_EVENTS.BATTLE_UPDATE,
        envelope(SOCKET_EVENTS.BATTLE_UPDATE, {
          type:   'player_joined',
          userId: socket.userId,
        })
      )
    } catch (err) {
      socket.emit(SOCKET_EVENTS.BATTLE_ERROR, envelope(
        SOCKET_EVENTS.BATTLE_ERROR,
        { code: 'JOIN_FAILED', message: 'Failed to join battle room', battleId },
      ))
    }
  })

  // ── battle:leave ─────────────────────────────────────────────────────────────
  // Payload: { battleId: string }
  socket.on(SOCKET_EVENTS.LEAVE_BATTLE, async ({ battleId } = {}) => {
    if (battleId) {
      await socket.leave(`battle:${battleId}`)
    }
  })

  // ── battle:submit ────────────────────────────────────────────────────────────
  // Notify the opponent that code was submitted (verdict comes from domain event)
  // Payload: { battleId: string, language: string }
  socket.on(SOCKET_EVENTS.SUBMIT_CODE, ({ battleId, language } = {}) => {
    if (!battleId) return

    emitToBattleExcept(socket, battleId, SOCKET_EVENTS.SUBMISSION_STATUS,
      envelope(SOCKET_EVENTS.SUBMISSION_STATUS, {
        submissionId: null, // actual submissionId arrives via domain event
        userId:       socket.userId,
        status:       'queued',
        language,
      })
    )
  })

  // ── battle:typing ────────────────────────────────────────────────────────────
  // Relay typing indicator to room (except sender)
  socket.on(SOCKET_EVENTS.TYPING_STATUS, ({ battleId, isTyping } = {}) => {
    if (!battleId) return

    emitToBattleExcept(socket, battleId, SOCKET_EVENTS.TYPING_STATUS,
      envelope(SOCKET_EVENTS.TYPING_STATUS, {
        userId: socket.userId,
        isTyping,
      })
    )
  })
}

// ─── Reconnection Recovery ──────────────────────────────────────────────────────

/**
 * R4: battle:resync
 *
 * Client emits after a reconnect. Server responds with authoritative  battle
 * state snapshot so the client can replace its entire local state.
 *
 * Payload: { battleId: string, minVersion?: number }
 * Response event: battle:state
 */
const _registerResyncHandler = (socket) => {
  socket.on(SOCKET_EVENTS.BATTLE_RESYNC, async ({ battleId, minVersion } = {}) => {
    if (!battleId) {
      return socket.emit(SOCKET_EVENTS.BATTLE_ERROR, envelope(
        SOCKET_EVENTS.BATTLE_ERROR,
        { code: 'MISSING_BATTLE_ID', message: 'battleId required for resync' },
      ))
    }

    try {
      const battle = await prisma.battle.findUnique({
        where:  { id: battleId },
        select: {
          id:          true,
          status:      true,
          startedAt:   true,
          endsAt:      true,
          player1Id:   true,
          player2Id:   true,
          winnerId:    true,
          problem:     { select: { id: true, title: true, difficulty: true } },
          submissions: {
            select: {
              id:         true,
              userId:     true,
              status:     true,
              verdict:    true,
              createdAt:  true,
            },
            orderBy: { createdAt: 'desc' },
            take: 50,
          },
        },
      })

      if (!battle) {
        return socket.emit(SOCKET_EVENTS.BATTLE_ERROR, envelope(
          SOCKET_EVENTS.BATTLE_ERROR,
          { code: 'BATTLE_NOT_FOUND', message: 'Battle does not exist', battleId },
        ))
      }

      // Compute remaining time
      const now            = Date.now()
      const endsAt         = battle.endsAt ? new Date(battle.endsAt).getTime() : null
      const timeRemaining  = endsAt ? Math.max(0, Math.floor((endsAt - now) / 1000)) : null

      // Track missed events count in Redis (for monitoring spikes)
      const redis         = getRedis()
      const missedKey     = `battle:missed_events:${battleId}:${socket.userId}`
      const missedRaw     = await redis.getdel(missedKey)
      const missedEvents  = missedRaw ? parseInt(missedRaw, 10) : 0

      socket.emit(SOCKET_EVENTS.BATTLE_STATE, envelope(
        SOCKET_EVENTS.BATTLE_STATE,
        {
          battleId,
          state: {
            status:      battle.status,
            players:     [battle.player1Id, battle.player2Id],
            winnerId:    battle.winnerId,
            problem:     battle.problem,
            timer:       timeRemaining,
            submissions: battle.submissions,
          },
          missedEvents,
        },
        minVersion ?? 1,
      ))
    } catch (err) {
      socket.emit(SOCKET_EVENTS.BATTLE_ERROR, envelope(
        SOCKET_EVENTS.BATTLE_ERROR,
        { code: 'RESYNC_FAILED', message: 'Failed to load battle state' },
      ))
    }
  })
}

// ─── Disconnect Handler ─────────────────────────────────────────────────────────

const _registerDisconnectHandler = (socket) => {
  socket.on(SOCKET_EVENTS.DISCONNECT, async (reason) => {
    if (!socket.userId) return

    try {
      const redis  = getRedis()
      const battle = await prisma.battle.findFirst({
        where: {
          OR:     [{ player1Id: socket.userId }, { player2Id: socket.userId }],
          status: 'IN_PROGRESS',
        },
        select: { id: true },
      })

      if (battle) {
        // Increment missed events counter so resync can report it
        const missedKey = `battle:missed_events:${battle.id}:${socket.userId}`
        await redis.incr(missedKey)
        await redis.expire(missedKey, 120) // 2-min window

        await matchmakingService.recordDisconnect({ prisma, redis, userId: socket.userId })
      }
    } catch (err) {
      // Non-fatal — log and continue
      console.error('[battle] disconnect handler error:', err.message)
    }
  })
}
