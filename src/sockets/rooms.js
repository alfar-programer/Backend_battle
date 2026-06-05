/**
 * sockets/rooms.js
 *
 * O(1) room management helpers.
 *
 * ADR-01: R2 — Replace O(n) socket iteration with Socket.IO room index lookups.
 * The previous `emitToUser` iterated io.sockets.sockets (O(n) per user).
 * All emits now target named rooms via the Socket.IO internal room index (O(1)).
 *
 * Room conventions:
 *   user:{userId}    — personal room, joined on every authenticated connection
 *   battle:{battleId} — joined explicitly via `battle:join`
 */

// ─── Personal Room ─────────────────────────────────────────────────────────────

/**
 * Join the authenticated user into their personal room immediately on connect.
 * Must be called for every authenticated socket regardless of namespace.
 *
 * @param {import('socket.io').Socket} socket
 */
export const joinUserRoom = (socket) => {
  if (socket.userId) {
    socket.join(`user:${socket.userId}`)
  }
}

// ─── O(1) Emit Helpers ─────────────────────────────────────────────────────────

/**
 * Emit an event to a specific user across all their connected sockets
 * within a given namespace.
 *
 * @param {import('socket.io').Namespace} namespace — e.g. io.of('/battle')
 * @param {string} userId
 * @param {string} event
 * @param {object} data
 */
export const emitToUser = (namespace, userId, event, data) => {
  namespace.to(`user:${userId}`).emit(event, data)
}

/**
 * Emit an event to all participants of a specific battle room
 * in the /battle namespace.
 *
 * @param {import('socket.io').Namespace} battleNs
 * @param {string} battleId
 * @param {string} event
 * @param {object} data
 */
export const emitToBattle = (battleNs, battleId, event, data) => {
  battleNs.to(`battle:${battleId}`).emit(event, data)
}

/**
 * Emit to all participants of a battle room EXCEPT the sender.
 *
 * @param {import('socket.io').Socket} socket — the sender's socket
 * @param {string} battleId
 * @param {string} event
 * @param {object} data
 */
export const emitToBattleExcept = (socket, battleId, event, data) => {
  socket.to(`battle:${battleId}`).emit(event, data)
}

// ─── Versioned Envelope Builder ────────────────────────────────────────────────

/**
 * Wraps a data payload in the standard versioned event envelope.
 * ADR-01 / PRD-06 R5 — every event includes a `version` field.
 *
 * @param {string}  eventName
 * @param {object}  data
 * @param {number}  [version=1]
 * @returns {{ version: number, eventName: string, data: object, timestamp: string }}
 */
export const envelope = (eventName, data, version = 1) => ({
  version,
  eventName,
  data,
  timestamp: new Date().toISOString(),
})
