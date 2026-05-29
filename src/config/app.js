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
}
