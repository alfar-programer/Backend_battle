import { Server } from 'socket.io'
import jwt from 'jsonwebtoken'
import { config } from '../config/app.js'
import { SOCKET_EVENTS } from '@devarena/constants'
import { getQueues } from '../queue/queues.js'
import prisma from '../database/index.js'
import * as matchmakingService from '../services/matchmaking.service.js'
import Redis from 'ioredis'
import { createBullMQConnection } from '../queue/connection.js'

const redisOptions = createBullMQConnection()
const redis = new Redis(redisOptions)

let io

export const initializeSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: {
      origin: config.cors.origins,
      credentials: true,
    },
    pingTimeout: 60000,
    pingInterval: 25000,
  })

  io.use(socketAuthMiddleware)

  io.on(SOCKET_EVENTS.CONNECTION, (socket) => {
    console.log(`Socket connected: ${socket.id}`)

    socket.on(SOCKET_EVENTS.DISCONNECT, async () => {
      console.log(`Socket disconnected: ${socket.id} (User: ${socket.userId})`)
      
      try {
        // Anti-abuse: check if user is in an active battle
        const activeBattle = await prisma.battle.findFirst({
          where: {
            OR: [{ player1Id: socket.userId }, { player2Id: socket.userId }],
            status: 'IN_PROGRESS'
          }
        })

        if (activeBattle) {
          await matchmakingService.recordDisconnect({ 
            prisma, 
            redis, 
            userId: socket.userId 
          })
          console.log(`Recorded disconnect for user ${socket.userId} during active battle ${activeBattle.id}`)
        }
      } catch (err) {
        console.error('Error recording disconnect:', err)
      }
    })

    socket.on(SOCKET_EVENTS.HEARTBEAT, () => {
      socket.emit(SOCKET_EVENTS.HEARTBEAT, { serverTime: Date.now() })
    })

    registerBattleEvents(socket)
    registerMatchmakingEvents(socket)
  })

  startDomainEventConsumers(io).catch((err) => {
    console.error('Failed to start domain event consumers:', err)
  })

  return io
}

const startDomainEventConsumers = async (ioInstance) => {
  const { Worker } = await import('bullmq')
  const { createBullMQConnection } = await import('../queue/connection.js')
  const { QUEUE_NAMES } = await import('../queue/queues.js')

  const connection = createBullMQConnection()

  // Consumer for submission events
  new Worker(
    QUEUE_NAMES.SUBMISSION_CALLBACK,
    async (job) => {
      const { submissionId, battleId, userId, status, verdict, executionTime, memory, error, stage, stdout, stderr } = job.data

      switch (job.name) {
        case 'submission.executing':
          ioInstance.to(`battle:${battleId}`).emit(SOCKET_EVENTS.BATTLE_UPDATE, {
            type: 'submission_status',
            submissionId,
            userId,
            status: 'RUNNING'
          })
          break

        case 'submission.executed':
          ioInstance.to(`battle:${battleId}`).emit(SOCKET_EVENTS.BATTLE_UPDATE, {
            type: 'submission_result',
            submissionId,
            userId,
            verdict,
            executionTime,
            memory,
            stdout,
            stderr
          })
          break

        case 'submission.failed':
          ioInstance.to(`battle:${battleId}`).emit(SOCKET_EVENTS.ERROR, {
            message: `Submission failed at ${stage}: ${error}`,
            submissionId
          })
          break
      }
    },
    { connection, concurrency: 10 }
  )

  // Consumer for matchmaking, rating, and dispute events
  new Worker(
    QUEUE_NAMES.SUBMISSION_CALLBACK, // Reusing the same queue for domain event routing
    async (job) => {
      switch (job.name) {
        case 'matchmaking.found': {
          const { battleId, player1Id, player2Id, problemId } = job.data
          // Notify both players
          emitToUser(player1Id, SOCKET_EVENTS.MATCHMAKING_JOIN, { 
            status: 'match_found', 
            battleId, 
            opponentId: player2Id,
            problemId
          })
          emitToUser(player2Id, SOCKET_EVENTS.MATCHMAKING_JOIN, { 
            status: 'match_found', 
            battleId, 
            opponentId: player1Id,
            problemId
          })
          break
        }

        case 'matchmaking.timeout': {
          const { userId } = job.data
          emitToUser(userId, 'matchmaking:timeout', { message: 'Matchmaking timed out' })
          break
        }

        case 'rating.updated': {
          const { userId, oldRating, newRating, delta } = job.data
          emitToUser(userId, 'rating:updated', { oldRating, newRating, delta })
          break
        }

        case 'leaderboard.updated': {
          ioInstance.emit('leaderboard:updated', job.data)
          break
        }

        case 'dispute.resolved': {
          const { battleId, winnerId, reason } = job.data
          ioInstance.to(`battle:${battleId}`).emit('battle:resolved', { winnerId, reason })
          break
        }
      }
    },
    { connection, concurrency: 10 }
  )
}

export const getIo = () => {
  if (!io) {
    throw new Error('Socket.io not initialized')
  }
  return io
}

const socketAuthMiddleware = async (socket, next) => {
  try {
    const token = socket.handshake.auth.token || socket.handshake.query.token
    if (!token) {
      return next(new Error('Authentication required'))
    }

    const decoded = jwt.verify(token, config.jwt.secret)
    socket.userId = decoded.userId
    socket.userRole = decoded.role
    next()
  } catch (error) {
    next(new Error('Invalid authentication'))
  }
}

const registerBattleEvents = (socket) => {
  socket.on(SOCKET_EVENTS.JOIN_BATTLE, async ({ battleId }) => {
    try {
      await socket.join(`battle:${battleId}`)
      socket.to(`battle:${battleId}`).emit(SOCKET_EVENTS.BATTLE_UPDATE, {
        type: 'player_joined',
        userId: socket.userId,
      })
    } catch (error) {
      socket.emit(SOCKET_EVENTS.ERROR, { message: 'Failed to join battle' })
    }
  })

  socket.on(SOCKET_EVENTS.LEAVE_BATTLE, async ({ battleId }) => {
    await socket.leave(`battle:${battleId}`)
  })

  socket.on(SOCKET_EVENTS.SUBMIT_CODE, async (data) => {
    socket.to(`battle:${data.battleId}`).emit(SOCKET_EVENTS.BATTLE_UPDATE, {
      type: 'code_submitted',
      userId: socket.userId,
    })
  })

  socket.on(SOCKET_EVENTS.CHAT_MESSAGE, async ({ battleId, message }) => {
    socket.to(`battle:${battleId}`).emit(SOCKET_EVENTS.CHAT_MESSAGE, {
      userId: socket.userId,
      message,
      timestamp: Date.now(),
    })
  })

  socket.on(SOCKET_EVENTS.TYPING_STATUS, async ({ battleId, isTyping }) => {
    socket.to(`battle:${battleId}`).emit(SOCKET_EVENTS.TYPING_STATUS, {
      userId: socket.userId,
      isTyping,
    })
  })
}

const registerMatchmakingEvents = (socket) => {
  socket.on(SOCKET_EVENTS.MATCHMAKING_JOIN, async () => {
    socket.join('matchmaking_queue')
    socket.emit(SOCKET_EVENTS.MATCHMAKING_JOIN, { status: 'searching' })
  })

  socket.on(SOCKET_EVENTS.MATCHMAKING_LEAVE, async () => {
    socket.leave('matchmaking_queue')
  })
}

export const emitToBattle = (battleId, event, data) => {
  if (io) {
    io.to(`battle:${battleId}`).emit(event, data)
  }
}

export const emitToUser = (userId, event, data) => {
  if (io) {
    const sockets = [...io.sockets.sockets.values()]
    const userSockets = sockets.filter((s) => s.userId === userId)
    userSockets.forEach((socket) => socket.emit(event, data))
  }
}
