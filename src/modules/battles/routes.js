import { Router } from "express"
import { authenticate } from "../../middleware/auth.js"
import { validate } from "../../middleware/validate.js"
import { z } from "zod"
import prisma from "../../database/index.js"
import { storageService } from "../../services/storage.service.js"
import { enqueueSubmissionExecution } from "../../queue/queues.js"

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

const submitSchema = z.object({
  code: z.string().min(1).max(100000), // 100KB limit
  language: z.enum(["JAVASCRIPT", "PYTHON", "JAVA", "CPP", "CSHARP", "GO", "RUST", "TYPESCRIPT"]),
  problemId: z.string().uuid(),
})

router.post("/:id/submit", authenticate, validate(submitSchema), async (req, res, next) => {
  try {
    const { id: battleId } = req.params
    const { code, language, problemId } = req.body
    const userId = req.userId

    // 1. Verify battle exists and user is part of it
    const battle = await prisma.battle.findUnique({
      where: { id: battleId },
      include: { problems: true }
    })

    if (!battle) {
      return res.status(404).json({ error: "Battle not found" })
    }

    const isPlayer = battle.player1Id === userId || battle.player2Id === userId
    if (!isPlayer) {
      return res.status(403).json({ error: "You are not a participant in this battle" })
    }

    // 2. Upload code to S3
    const { key, bucket } = await storageService.uploadCodeSubmission({
      battleId,
      userId,
      problemId,
      code
    })

    // 3. Create submission record
    const submission = await prisma.submission.create({
      data: {
        battleId,
        userId,
        problemId,
        language,
        submissionKey: key,
        submissionBucket: bucket,
        status: "QUEUED"
      }
    })

    // 4. Enqueue to BullMQ
    await enqueueSubmissionExecution({
      submissionId: submission.id,
      battleId,
      userId,
      problemId,
      submissionKey: key,
      language
    })

    res.status(201).json({
      success: true,
      submissionId: submission.id,
      status: "QUEUED"
    })
  } catch (error) {
    next(error)
  }
})

export default router
