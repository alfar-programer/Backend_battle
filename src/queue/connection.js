import { config } from '../config/app.js'

/**
 * Parses REDIS_URL and returns IORedis-compatible connection options.
 * Uses DB index 3 to isolate BullMQ keys from the rest of the application.
 *
 * @param {string} [redisUrl]
 * @returns {{ host: string, port: number, username?: string, password?: string, tls?: object, db: number }}
 */
export const createBullMQConnection = (redisUrl = config.redis.url) => {
  if (!redisUrl) {
    throw new Error('REDIS_URL is required for BullMQ')
  }

  const parsed = new URL(redisUrl)

  return {
    host: parsed.hostname,
    port: Number.parseInt(parsed.port, 10) || 6379,
    username: parsed.username || undefined,
    password: parsed.password || undefined,
    tls: parsed.protocol === 'rediss:' ? {} : undefined,
    db: 3, // Isolated BullMQ database index
  }
}
