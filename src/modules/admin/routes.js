import { Router } from "express"
import { authenticate } from "../../middleware/auth.js"
import { requireAdmin } from "../../middleware/authorization.js"
import disputeRoutes from "./disputes/routes.js"

const router = Router()

router.use(authenticate)
router.use(requireAdmin)

router.use("/disputes", disputeRoutes)

router.get("/dashboard", async (req, res) => {
  res.json({ success: true, message: "Admin dashboard stats - to be implemented" })
})

router.get("/users", async (req, res) => {
  res.json({ success: true, message: "List all users - to be implemented" })
})

router.get("/battles", async (req, res) => {
  res.json({ success: true, message: "List all battles - to be implemented" })
})

router.get("/problems", async (req, res) => {
  res.json({ success: true, message: "List all problems - to be implemented" })
})

router.post("/problems", async (req, res) => {
  res.json({ success: true, message: "Create problem - to be implemented" })
})

router.put("/problems/:id", async (req, res) => {
  res.json({ success: true, message: "Update problem - to be implemented" })
})

router.delete("/problems/:id", async (req, res) => {
  res.json({ success: true, message: "Delete problem - to be implemented" })
})

export default router
