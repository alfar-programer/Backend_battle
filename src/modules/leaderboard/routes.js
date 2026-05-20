import { Router } from "express"

const router = Router()

router.get("/", async (req, res) => {
  res.json({ success: true, message: "Get leaderboard - to be implemented" })
})

router.get("/weekly", async (req, res) => {
  res.json({ success: true, message: "Get weekly leaderboard - to be implemented" })
})

router.get("/monthly", async (req, res) => {
  res.json({ success: true, message: "Get monthly leaderboard - to be implemented" })
})

export default router
