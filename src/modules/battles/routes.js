import { Router } from "express"
import { authenticate } from "../../middleware/auth.js"

const router = Router()

router.post("/", authenticate, async (req, res) => {
  res.json({ success: true, message: "Create battle - to be implemented" })
})

router.get("/", authenticate, async (req, res) => {
  res.json({ success: true, message: "List battles - to be implemented" })
})

router.get("/:id", authenticate, async (req, res) => {
  res.json({ success: true, message: "Get battle details - to be implemented" })
})

router.get("/:id/submissions", authenticate, async (req, res) => {
  res.json({ success: true, message: "Get battle submissions - to be implemented" })
})

export default router
