import { Router } from 'express'
import { judge0WebhookHandler } from './judge0.webhook.js'

const router = Router()

/**
 * POST /api/webhooks/judge0
 *
 * Uses express.raw() BEFORE json() so req.body is a Buffer for HMAC verification.
 * The raw body must be intact — do not add express.json() before this route.
 */
router.post(
  '/judge0',
  (req, res, next) => {
    // Only apply raw body parsing if content-type is JSON or absent
    const contentType = req.headers['content-type'] ?? ''
    if (contentType.includes('application/json') || contentType === '') {
      return require('express').raw({ type: '*/*', limit: '1mb' })(req, res, next)
    }
    next()
  },
  judge0WebhookHandler,
)

export default router
