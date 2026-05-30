import { Router } from "express"
import { authenticate } from "../../../middleware/auth.js"
import { requireAdmin } from "../../../middleware/authorization.js"
import * as disputeService from "../../../services/dispute.service.js"
import { enqueueDisputeResolve } from "../../../queue/queues.js"
import prisma from "../../../database/index.js"

const router = Router()

// All routes here require authentication and admin role
router.use(authenticate)
router.use(requireAdmin)

/**
 * GET /
 * List all disputed battles.
 */
router.get("/", async (req, res) => {
  try {
    const { page, limit } = req.query
    const result = await disputeService.listDisputedBattles({
      prisma,
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 20
    })
    res.json({ success: true, ...result })
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to list disputes" })
  }
})

/**
 * GET /:id
 * Get details for a specific dispute.
 */
router.get("/:id", async (req, res) => {
  try {
    const battleId = req.params.id
    const result = await disputeService.getDisputeDetail({ prisma, battleId })
    res.json({ success: true, data: result })
  } catch (error) {
    const status = error.code === 'NOT_FOUND' ? 404 : 500
    res.status(status).json({ success: false, message: error.message })
  }
})

/**
 * POST /resolve
 * Resolve a dispute.
 */
router.post("/resolve", async (req, res) => {
  try {
    const { battleId, winnerId, reason } = req.body

    if (!battleId) {
      return res.status(400).json({ success: false, message: "battleId is required" })
    }

    // Hand off to dispute worker for atomic resolution
    await enqueueDisputeResolve({
      battleId,
      winnerId: winnerId || null,
      adminReason: reason || 'Resolved by admin'
    })

    res.json({ 
      success: true, 
      message: "Dispute resolution enqueued. Ratings will be updated shortly." 
    })
  } catch (error) {
    res.status(500).json({ success: false, message: "Failed to enqueue dispute resolution" })
  }
})

export default router
