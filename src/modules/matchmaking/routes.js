import { Router } from "express"
import { authenticate } from "../../middleware/auth.js"

const router = Router()

router.post("/join", authenticate, async (req, res) => {
  res.json({ success: true, message: "Join matchmaking queue - to be implemented" })
})

router.post("/leave", authenticate, async (req, res) => {
  res.json({ success: true, message: "Leave matchmaking queue - to be implemented" })
})

router.get("/status", authenticate, async (req, res) => {
  res.json({ success: true, message: "Get matchmaking status - to be implemented" })
})

export default router
