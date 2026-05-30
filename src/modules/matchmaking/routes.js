import { Router } from "express"
import { authenticate } from "../../middleware/auth.js"
import * as matchmakingService from "../../services/matchmaking.service.js"
import { enqueueMatchmakingProcess } from "../../queue/queues.js"
import prisma from "../../database/index.js"
import { createBullMQConnection } from "../../queue/connection.js"
import Redis from "ioredis"

const router = Router()
const redisOptions = createBullMQConnection()
const redis = new Redis(redisOptions)

/**
 * POST /join
 * Join the matchmaking queue.
 */
router.post("/join", authenticate, async (req, res) => {
  try {
    const userId = req.user.id
    const rating = req.user.rating

    // 1. Check for matchmaking ban
    const banExpiry = await matchmakingService.checkMatchmakingBan({ prisma, userId })
    if (banExpiry) {
      return res.status(403).json({
        success: false,
        message: `You are banned from matchmaking until ${banExpiry.toISOString()}`,
        code: 'MATCHMAKING_BANNED',
        bannedUntil: banExpiry
      })
    }

    // 2. Join queue
    const result = await matchmakingService.joinQueue({ redis, userId, rating })

    if (result.status === 'match_found') {
      const [p1Id, p2Id] = result.players
      // Handoff to background worker to create the Battle
      await enqueueMatchmakingProcess({ player1Id: p1Id, player2Id: p2Id, type: 'RANKED' })
    }

    res.json({ success: true, status: result.status })
  } catch (error) {
    console.error('Matchmaking join error:', error)
    res.status(500).json({ success: false, message: "Failed to join matchmaking" })
  }
})

/**
 * POST /leave
 * Leave the matchmaking queue.
 */
router.post("/leave", authenticate, async (req, res) => {
  try {
    const userId = req.user.id
    await matchmakingService.leaveQueue({ redis, userId })
    res.json({ success: true, message: "Left matchmaking queue" })
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to leave matchmaking" })
  }
})

/**
 * GET /status
 * Get current matchmaking status for the user.
 */
router.get("/status", authenticate, async (req, res) => {
  try {
    const userId = req.user.id
    const status = await matchmakingService.getQueueStatus({ redis, userId })
    
    if (!status) {
      return res.json({ success: true, inQueue: false })
    }

    res.json({ 
      success: true, 
      inQueue: true, 
      enqueuedAt: status.enqueuedAt,
      secondsInQueue: status.secondsInQueue
    })
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to get matchmaking status" })
  }
})

export default router
