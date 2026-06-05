/**
 * sockets/matchmaking.js
 *
 * /matchmaking namespace — queue join/leave and match notification handlers.
 *
 * PRD-06 §R1:
 *   - Dedicated namespace: /matchmaking
 *   - Rate limit: 30 msg/min (handled at Nginx / express-rate-limit layer)
 *   - Auth: required (MATCHMAKING_JOIN / LEAVE emit personal tokens)
 *
 * PRD-06 §R3 — documented event schemas:
 *   matchmaking:join          { /* acknowledgement: 'searching' *\/ }
 *   matchmaking:leave         { /* acknowledgement: 'left' *\/ }
 *   match:found               { battleId, opponent: { id }, problem: { id } }
 *   matchmaking:error         { code, message }
 *   matchmaking:timeout       { message }
 *
 * ADR-01 BOUNDARY: no DB access here. Match/timeout events arrive via
 * domain events consumed in sockets/index.js and emitted via emitToUser.
 */

import { SOCKET_EVENTS }      from '@devarena/constants'
import { joinUserRoom, envelope } from './rooms.js'

// ─── Namespace Bootstrap ────────────────────────────────────────────────────────

/**
 * Attach all /matchmaking namespace connection logic.
 *
 * @param {import('socket.io').Namespace} matchmakingNs
 */
export const registerMatchmakingNamespace = (matchmakingNs) => {
  matchmakingNs.on(SOCKET_EVENTS.CONNECTION, (socket) => {
    // R2: personal room for targeted notifications (match:found, timeout)
    joinUserRoom(socket)

    _registerJoinHandler(socket)
    _registerLeaveHandler(socket)
    _registerDisconnectHandler(socket)
  })
}

// ─── Event Handlers ─────────────────────────────────────────────────────────────

/**
 * matchmaking:join
 * Client signals intent to enter the queue.
 * Actual queue logic runs via the API → BullMQ → matchmaking worker flow.
 * This handler joins the shared notification room and confirms to the client.
 */
const _registerJoinHandler = (socket) => {
  socket.on(SOCKET_EVENTS.MATCHMAKING_JOIN, () => {
    socket.join('matchmaking_queue')

    socket.emit(SOCKET_EVENTS.MATCHMAKING_JOIN,
      envelope(SOCKET_EVENTS.MATCHMAKING_JOIN, {
        status:  'searching',
        message: 'You have joined the matchmaking queue',
      })
    )
  })
}

/**
 * matchmaking:leave
 * Client signals intent to leave the queue.
 */
const _registerLeaveHandler = (socket) => {
  socket.on(SOCKET_EVENTS.MATCHMAKING_LEAVE, () => {
    socket.leave('matchmaking_queue')

    socket.emit(SOCKET_EVENTS.MATCHMAKING_LEAVE,
      envelope(SOCKET_EVENTS.MATCHMAKING_LEAVE, {
        status:  'left',
        message: 'Removed from matchmaking queue',
      })
    )
  })
}

/**
 * On disconnect, clean up presence in the matchmaking room.
 * The API / worker handles the actual Redis queue removal via the REST route.
 */
const _registerDisconnectHandler = (socket) => {
  socket.on(SOCKET_EVENTS.DISCONNECT, () => {
    socket.leave('matchmaking_queue')
  })
}
