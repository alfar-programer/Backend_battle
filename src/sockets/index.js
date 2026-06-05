/**
 * sockets/index.js
 *
 * Realtime Gateway bootstrap.
 *
 * Responsibilities (ADR-01 §Realtime Gateway):
 *   1. Create the three Socket.IO namespaces (/battle, /chat, /matchmaking)
 *   2. Apply authentication middleware to each namespace
 *   3. Delegate all event handler registration to the per-namespace modules
 *   4. Consume domain events from BullMQ and forward to the correct namespace
 *
 * BOUNDARY RULES (ADR-01):
 *   ✅ Owns  — Socket.IO namespaces, room management, connection lifecycle
 *   ✅ Reads — domain events from BullMQ queues (SUBMISSION_CALLBACK)
 *   ❌ Never — reads/writes to database directly
 *   ❌ Never — calls Judge0 or other external APIs
 *   ❌ Never — imports worker internals
 */

import { Server }                         from 'socket.io'
import { SOCKET_EVENTS, SOCKET_NAMESPACES } from '@devarena/constants'
import { config }                         from '../config/app.js'
import { createBullMQConnection }         from '../queue/connection.js'
import { QUEUE_NAMES }                    from '../queue/queues.js'

import { socketAuthMiddleware, optionalSocketAuth, handleAuthLogout, handleSessionRevoked } from './auth.js'
import { emitToUser, emitToBattle, envelope }                                               from './rooms.js'
import { registerBattleNamespace }                                                          from './battle.js'
import { registerChatNamespace }                                                            from './chat.js'
import { registerMatchmakingNamespace }                                                     from './matchmaking.js'

// ─── Singleton io instance ──────────────────────────────────────────────────────

let io = null

// ─── Initialization ─────────────────────────────────────────────────────────────

/**
 * Create the Socket.IO server, apply middleware, register namespaces, and
 * start the domain event consumer loop.
 *
 * @param {import('http').Server} httpServer
 * @returns {import('socket.io').Server}
 */
export const initializeSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin:      config.cors.origins,
      credentials: true,
    },
    pingTimeout:  60_000,
    pingInterval: 25_000,
  })

  // ── /battle namespace ──────────────────────────────────────────────────────
  const battleNs = io.of(SOCKET_NAMESPACES.BATTLE)
  battleNs.use(socketAuthMiddleware)
  registerBattleNamespace(battleNs)

  // ── /chat namespace ────────────────────────────────────────────────────────
  const chatNs = io.of(SOCKET_NAMESPACES.CHAT)
  chatNs.use(optionalSocketAuth)        // guests can read history
  registerChatNamespace(chatNs)

  // ── /matchmaking namespace ─────────────────────────────────────────────────
  const matchmakingNs = io.of(SOCKET_NAMESPACES.MATCHMAKING)
  matchmakingNs.use(socketAuthMiddleware)
  registerMatchmakingNamespace(matchmakingNs)

  // ── Domain event consumers ─────────────────────────────────────────────────
  _startDomainEventConsumers({ battleNs, chatNs, matchmakingNs }).catch((err) => {
    console.error('[socket] Failed to start domain event consumers:', err)
  })

  console.log('[socket] Namespaces initialised:', [
    SOCKET_NAMESPACES.BATTLE,
    SOCKET_NAMESPACES.CHAT,
    SOCKET_NAMESPACES.MATCHMAKING,
  ].join(', '))

  return io
}

// ─── Accessor ───────────────────────────────────────────────────────────────────

export const getIo = () => {
  if (!io) throw new Error('[socket] Socket.IO has not been initialised yet')
  return io
}

/**
 * Emit to a battle room from outside the socket layer (e.g., API routes).
 * Thin wrapper — callers should prefer enqueuing a domain event instead.
 *
 * @param {string} battleId
 * @param {string} event
 * @param {object} data
 */
export const emitToBattleRoom = (battleId, event, data) => {
  if (!io) return
  const battleNs = io.of(SOCKET_NAMESPACES.BATTLE)
  emitToBattle(battleNs, battleId, event, data)
}

// ─── Domain Event Consumers ─────────────────────────────────────────────────────

/**
 * Start BullMQ Workers that listen for domain events and forward them to the
 * correct Socket.IO namespace.
 *
 * ADR-01: Workers MUST NOT import Socket.IO — these consumers live inside the
 * Realtime Gateway process (server.js), so they are the correct boundary  owner.
 */
const _startDomainEventConsumers = async ({ battleNs, matchmakingNs }) => {
  const { Worker }    = await import('bullmq')
  const connection    = createBullMQConnection()

  // ── Submission domain events → /battle namespace ─────────────────────────
  new Worker(
    QUEUE_NAMES.SUBMISSION_CALLBACK,
    async (job) => {
      const d = job.data

      switch (job.name) {

        case 'submission.executing':
          battleNs.to(`battle:${d.battleId}`).emit(
            SOCKET_EVENTS.SUBMISSION_STATUS,
            envelope(SOCKET_EVENTS.SUBMISSION_STATUS, {
              submissionId: d.submissionId,
              userId:       d.userId,
              status:       'running',
            }),
          )
          break

        case 'submission.executed':
          battleNs.to(`battle:${d.battleId}`).emit(
            SOCKET_EVENTS.SUBMISSION_RESULT,
            envelope(SOCKET_EVENTS.SUBMISSION_RESULT, {
              submissionId: d.submissionId,
              userId:       d.userId,
              verdict:      d.verdict,
              passed:       d.passed,
              failed:       d.failed,
              executionTime: d.executionTime,
              memory:        d.memory,
              stdout:        d.stdout,
              stderr:        d.stderr,
            }),
          )
          break

        case 'submission.failed':
          battleNs.to(`battle:${d.battleId}`).emit(
            SOCKET_EVENTS.BATTLE_ERROR,
            envelope(SOCKET_EVENTS.BATTLE_ERROR, {
              battleId:     d.battleId,
              submissionId: d.submissionId,
              code:         'EXECUTION_FAILED',
              message:      `Execution failed at ${d.stage}: ${d.error}`,
            }),
          )
          break

        // ── Matchmaking events → /matchmaking namespace ───────────────────
        case 'matchmaking.found': {
          const { battleId, player1Id, player2Id, problemId } = d
          const payload = (opponentId) => envelope(SOCKET_EVENTS.MATCH_FOUND, {
            battleId,
            opponent: { id: opponentId },
            problem:  { id: problemId },
          })
          emitToUser(matchmakingNs, player1Id, SOCKET_EVENTS.MATCH_FOUND, payload(player2Id))
          emitToUser(matchmakingNs, player2Id, SOCKET_EVENTS.MATCH_FOUND, payload(player1Id))
          break
        }

        case 'matchmaking.timeout': {
          emitToUser(matchmakingNs, d.userId, SOCKET_EVENTS.MATCHMAKING_TIMEOUT,
            envelope(SOCKET_EVENTS.MATCHMAKING_TIMEOUT, { message: 'Matchmaking timed out — no opponent found' }),
          )
          break
        }

        case 'matchmaking.error': {
          emitToUser(matchmakingNs, d.userId, SOCKET_EVENTS.MATCHMAKING_ERROR,
            envelope(SOCKET_EVENTS.MATCHMAKING_ERROR, {
              code:    d.code    ?? 'MATCHMAKING_ERROR',
              message: d.message ?? 'An error occurred during matchmaking',
            }),
          )
          break
        }

        // ── Rating events → /battle namespace (personal room) ─────────────
        case 'rating.updated': {
          const { userId, oldRating, newRating, delta } = d
          emitToUser(battleNs, userId, SOCKET_EVENTS.RATING_UPDATED,
            envelope(SOCKET_EVENTS.RATING_UPDATED, { oldRating, newRating, delta }),
          )
          break
        }

        case 'leaderboard.updated': {
          battleNs.emit(SOCKET_EVENTS.LEADERBOARD_UPDATED,
            envelope(SOCKET_EVENTS.LEADERBOARD_UPDATED, d),
          )
          break
        }

        // ── Dispute events → /battle namespace ────────────────────────────
        case 'dispute.resolved': {
          const { battleId, winnerId, reason } = d
          battleNs.to(`battle:${battleId}`).emit(
            SOCKET_EVENTS.BATTLE_RESOLVED,
            envelope(SOCKET_EVENTS.BATTLE_RESOLVED, { battleId, winnerId, reason }),
          )
          break
        }

        // ── Auth events → /battle namespace (personal room) ───────────────
        case 'auth.logged_out': {
          handleAuthLogout(battleNs, d)
          break
        }

        case 'auth.session_revoked': {
          handleSessionRevoked(battleNs, d)
          break
        }

        default:
          // Unknown job name — do not throw; just ignore to avoid Worker crash
          break
      }
    },
    { connection, concurrency: 20 },
  )
}
