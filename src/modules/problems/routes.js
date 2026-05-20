import { Router } from "express"
import { authenticate } from "../../middleware/auth.js"

const router = Router()

router.get("/", async (req, res) => {
  res.json({ success: true, message: "List problems - to be implemented" })
})

router.get("/:slug", async (req, res) => {
  res.json({ success: true, message: "Get problem details - to be implemented" })
})

router.get("/:slug/submissions", authenticate, async (req, res) => {
  res.json({ success: true, message: "Get problem submissions - to be implemented" })
})

export default router
