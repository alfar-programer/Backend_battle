/**
 * PRD-04 — Judge0 Webhook Handler
 *
 * POST /api/webhooks/judge0
 *
 * Security:  HMAC-SHA256 of raw request body against JUDGE0_CALLBACK_SECRET
 * Idempotency: Deduplicated via Submission.processedAt — safe to call N times
 */
import crypto from 'node:crypto'
import { config } from '../../config/app.js'
import prisma from '../../database/index.js'
import { enqueueRealtimeEvent } from '../../queue/queues.js'

// Judge0 status IDs (in-queue / processing = still running)
const RUNNING_STATUS_IDS = new Set([1, 2])

/**
 * Maps a Judge0 status.id to the Prisma SubmissionStatus enum.
 * @param {number} statusId
 * @returns {string}
 */
const mapStatusId = (statusId) => {
  switch (statusId) {
    case 3:  return 'ACCEPTED'
    case 4:  return 'WRONG_ANSWER'
    case 5:  return 'TIME_LIMIT_EXCEEDED'
    case 6:  return 'COMPILATION_ERROR'
    default: return 'RUNTIME_ERROR'
  }
}

/**
 * Verify the HMAC-SHA256 signature sent by Judge0.
 *
 * Judge0 sends: X-Hub-Signature-256: sha256=<hex>
 * We compute:   HMAC-SHA256(rawBody, JUDGE0_CALLBACK_SECRET)
 *
 * Uses crypto.timingSafeEqual to prevent timing attacks.
 *
 * @param {Buffer} rawBody
 * @param {string} signatureHeader  — value of X-Hub-Signature-256
 * @param {string} secret
 * @returns {boolean}
 */
export const verifyHmacSignature = (rawBody, signatureHeader, secret) => {
  if (!signatureHeader || !secret) return false

  const expected = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex')

  const provided = signatureHeader.replace(/^sha256=/, '')

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, 'hex'),
      Buffer.from(provided, 'hex'),
    )
  } catch {
    return false
  }
}

/**
 * Express handler for `POST /api/webhooks/judge0`.
 *
 * NOTE: This route must be mounted with `express.raw({ type: '*\/*' })`
 * BEFORE the global `express.json()` middleware so `req.body` is a Buffer.
 */
export const judge0WebhookHandler = async (req, res) => {
  // ── 1. Verify HMAC signature ──────────────────────────────────────────────
  const secret = config.judge0?.callbackSecret
  const signature = req.headers['x-hub-signature-256']
  const rawBody = req.body // Buffer — set by express.raw()

  if (!verifyHmacSignature(rawBody, signature, secret)) {
    return res.status(401).json({ error: 'Invalid webhook signature' })
  }

  // ── 2. Parse payload ───────────────────────────────────────────────────────
  let payload
  try {
    payload = JSON.parse(rawBody.toString('utf8'))
  } catch {
    return res.status(400).json({ error: 'Invalid JSON payload' })
  }

  const { token, status, stdout, stderr, compile_output, time, memory } = payload

  if (!token) {
    return res.status(400).json({ error: 'Missing Judge0 token' })
  }

  // Judge0 may fire the webhook while still processing — ignore
  if (status?.id && RUNNING_STATUS_IDS.has(status.id)) {
    return res.status(200).json({ ok: true, skipped: 'still processing' })
  }

  // ── 3. Lookup submission ───────────────────────────────────────────────────
  const submission = await prisma.submission.findFirst({
    where: { judge0Token: token },
  })

  if (!submission) {
    // Token unknown — could be a stale retry; return 200 to stop retries
    return res.status(200).json({ ok: true, skipped: 'token not found' })
  }

  // ── 4. Idempotency check ───────────────────────────────────────────────────
  if (submission.processedAt) {
    return res.status(200).json({ ok: true, skipped: 'already processed' })
  }

  // ── 5. Persist verdict ────────────────────────────────────────────────────
  const finalStatus = mapStatusId(status?.id)
  const decode = (b64) => (b64 ? Buffer.from(b64, 'base64').toString('utf8') : null)

  await prisma.submission.update({
    where: { id: submission.id },
    data: {
      status: finalStatus,
      executionTime: time ? Math.round(Number.parseFloat(time) * 1000) : null,
      memoryUsed: memory ?? null,
      processedAt: new Date(),
    },
  })

  // ── 6. Emit `submission.executed` domain event → Realtime Gateway ─────────
  await enqueueRealtimeEvent('submission.executed', {
    submissionId: submission.id,
    battleId: submission.battleId,
    userId: submission.userId,
    verdict: finalStatus,
    executionTime: time,
    memory,
    stdout: decode(stdout),
    stderr: decode(stderr) ?? decode(compile_output),
  })

  return res.status(200).json({ ok: true })
}
