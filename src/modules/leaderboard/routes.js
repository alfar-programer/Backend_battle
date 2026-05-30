import { Router } from "express"
import * as cacheService from "../../services/cache.service.js"
import prisma from "../../database/index.js"
import { createBullMQConnection } from "../../queue/connection.js"
import Redis from "ioredis"

const router = Router()
const redisOptions = createBullMQConnection()
const redis = new Redis(redisOptions)

/**
 * GET /
 * Get global leaderboard (Redis-first with PG fallback).
 */
router.get("/", async (req, res) => {
  try {
    const { page, limit } = req.query
    const offset = (parseInt(page) - 1 || 0) * (parseInt(limit) || 100)
    
    const result = await cacheService.getLeaderboardWithFallback({
      redis,
      prisma,
      offset,
      limit: parseInt(limit) || 100
    })

    res.json({ success: true, ...result })
  } catch (error) {
    console.error('Leaderboard error:', error)
    res.status(500).json({ success: false, message: "Failed to fetch leaderboard" })
  }
})

/**
 * GET /weekly
 * Weekly leaderboard (to be implemented with specific seasonal keys if needed)
 */
router.get("/weekly", async (req, res) => {
  res.json({ success: true, message: "Weekly leaderboard - to be implemented with seasonal keys" })
})

/**
 * GET /monthly
 * Monthly leaderboard
 */
router.get("/monthly", async (req, res) => {
  res.json({ success: true, message: "Monthly leaderboard - to be implemented with seasonal keys" })
})

export default router
