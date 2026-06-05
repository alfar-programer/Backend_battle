/**
 * sockets/auth.js
 *
 * Shared Socket.IO authentication middleware.
 * All namespaces import from here — single source of truth for token verification.
 *
 * ADR-01: Realtime Gateway boundary — this file is the ONLY place that touches
 * JWT inside the socket layer; namespaces must not duplicate this logic.
 */

import jwt from 'jsonwebtoken'
import { config } from '../config/app.js'
import { SOCKET_EVENTS } from '@devarena/constants'

// ─── Strict Auth (required) ────────────────────────────────────────────────────
// Used by: /battle, /matchmaking namespaces
export const socketAuthMiddleware = async (socket, next) => {
  try {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization?.replace('Bearer ', '') ||
      socket.handshake.query?.token

    if (!token) {
      return next(new Error('AUTH_REQUIRED: No token provided'))
    }

    const decoded = jwt.verify(token, config.jwt.secret)

    socket.userId   = decoded.userId
    socket.userRole = decoded.role ?? 'user'

    next()
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return next(new Error('AUTH_EXPIRED: Token has expired'))
    }
    next(new Error('AUTH_INVALID: Token verification failed'))
  }
}

// ─── Optional Auth ─────────────────────────────────────────────────────────────
// Used by: /chat namespace — unauthenticated viewers are allowed (read-only)
export const optionalSocketAuth = async (socket, next) => {
  const token =
    socket.handshake.auth?.token ||
    socket.handshake.query?.token

  if (!token) {
    // Allow anonymous connection; mark userId as null so handlers can gate writes
    socket.userId   = null
    socket.userRole = 'guest'
    return next()
  }

  try {
    const decoded = jwt.verify(token, config.jwt.secret)
    socket.userId   = decoded.userId
    socket.userRole = decoded.role ?? 'user'
    next()
  } catch {
    // Invalid token → treat as guest rather than blocking connection
    socket.userId   = null
    socket.userRole = 'guest'
    next()
  }
}

// ─── Auth Domain Event Handler ─────────────────────────────────────────────────
// Called from sockets/index.js when auth.logged_out domain event fires.
// Emits auth:force-logout to the user's personal room on the /battle namespace.
export const handleAuthLogout = (battleNs, { userId }) => {
  battleNs.to(`user:${userId}`).emit(SOCKET_EVENTS.AUTH_FORCE_LOGOUT, {
    version:   1,
    eventName: SOCKET_EVENTS.AUTH_FORCE_LOGOUT,
    data:      { reason: 'Session terminated by server' },
    timestamp: new Date().toISOString(),
  })
}

// ─── Auth Session Revocation ───────────────────────────────────────────────────
export const handleSessionRevoked = (battleNs, { userId, sessionId }) => {
  battleNs.to(`user:${userId}`).emit(SOCKET_EVENTS.AUTH_SESSION_REVOKED, {
    version:   1,
    eventName: SOCKET_EVENTS.AUTH_SESSION_REVOKED,
    data:      { sessionId },
    timestamp: new Date().toISOString(),
  })
}
