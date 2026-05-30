/**
 * Application configuration.
 *
 * All tunables come from environment variables so that no code change is
 * required to adjust behaviour between environments.  Values are read once
 * at startup; restart the process after changing env vars.
 */
export const config = {
  port: parseInt(process.env.PORT, 10) || 4000,
  nodeEnv: process.env.NODE_ENV || 'development',

  jwt: {
    secret: process.env.JWT_SECRET,
    expiration: process.env.JWT_EXPIRATION || '7d',
  },

  github: {
    clientId: process.env.GITHUB_CLIENT_ID,
    clientSecret: process.env.GITHUB_CLIENT_SECRET,
    callbackUrl: process.env.GITHUB_CALLBACK_URL,
  },

  cors: {
    origins: process.env.CORS_ORIGINS
      ? process.env.CORS_ORIGINS.split(',')
      : ['http://localhost:5173', 'http://localhost:5174'],
  },

  judge0: {
    url: process.env.JUDGE0_URL,
    apiKey: process.env.JUDGE0_API_KEY,
    callbackSecret: process.env.JUDGE0_CALLBACK_SECRET,
  },

  redis: {
    url: process.env.REDIS_URL,
  },

  storage: {
    endpoint: process.env.S3_ENDPOINT || process.env.MINIO_ENDPOINT,
    region: process.env.S3_REGION || 'us-east-1',
    bucket: process.env.S3_BUCKET || 'devarena-submissions',
    accessKeyId: process.env.S3_ACCESS_KEY_ID || process.env.MINIO_ROOT_USER,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || process.env.MINIO_ROOT_PASSWORD,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
  },

  // ── PRD-05: Elo / MMR ──────────────────────────────────────────────────────
  // K-factor used once a player has > PROVISIONAL_GAMES battles.
  // Provisional players (new accounts) use a higher K for faster convergence.
  rating: {
    kFactor: parseInt(process.env.RATING_K_FACTOR, 10) || 32,
    provisionalGames: parseInt(process.env.RATING_PROVISIONAL_GAMES, 10) || 10,
    provisionalKFactor: parseInt(process.env.RATING_PROVISIONAL_K_FACTOR, 10) || 64,
  },

  // ── PRD-05: Matchmaking ────────────────────────────────────────────────────
  // MATCHMAKING_EXPANSION can override the default expansion tiers via JSON,
  // e.g. '[[10,50],[20,100],[30,200],[60,400],[999999,999999]]'
  // Each entry is [maxSecondsInQueue, maxRatingDelta].
  // The last entry effectively means "no limit".
  matchmaking: {
    timeoutMs: parseInt(process.env.MATCHMAKING_TIMEOUT_MS, 10) || 60_000,
    expansionTiers: process.env.MATCHMAKING_EXPANSION
      ? JSON.parse(process.env.MATCHMAKING_EXPANSION)
      : [
          [10, 50],
          [20, 100],
          [30, 200],
          [60, 400],
          [Infinity, Infinity],
        ],
    // Anti-abuse: ban from queue after this many disconnects in 24 h
    disconnectBanThreshold: parseInt(process.env.MATCHMAKING_DISCONNECT_BAN_THRESHOLD, 10) || 3,
    disconnectBanDurationMs:
      parseInt(process.env.MATCHMAKING_DISCONNECT_BAN_DURATION_MS, 10) || 60 * 60 * 1000, // 1 h
  },
}
