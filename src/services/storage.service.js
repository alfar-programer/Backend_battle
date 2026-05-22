import { config } from '../config/app.js'

const DEFAULT_BUCKET = 'devarena-submissions'
let awsSdkPromise

const loadAwsSdk = async () => {
  if (!awsSdkPromise) {
    awsSdkPromise = import('@aws-sdk/client-s3')
  }

  return awsSdkPromise
}

const sanitizePathSegment = (value) => {
  const segment = String(value ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
  return segment || 'unknown'
}

export const createSubmissionKey = ({ battleId, userId, problemId, now = new Date() }) => {
  const timestamp = now.toISOString().replace(/[:.]/g, '-')
  return [
    'submissions',
    sanitizePathSegment(battleId),
    sanitizePathSegment(userId),
    sanitizePathSegment(problemId),
    `${timestamp}.txt`,
  ].join('/')
}

export const streamToString = async (body) => {
  if (body == null) {
    return ''
  }

  if (typeof body === 'string') {
    return body
  }

  if (Buffer.isBuffer(body)) {
    return body.toString('utf8')
  }

  if (body instanceof Uint8Array) {
    return Buffer.from(body).toString('utf8')
  }

  if (typeof body.transformToString === 'function') {
    return body.transformToString('utf8')
  }

  if (typeof body.getReader === 'function') {
    const reader = body.getReader()
    const chunks = []
    let reading = true

    while (reading) {
      const { done, value } = await reader.read()
      if (done) {
        reading = false
      } else {
        chunks.push(Buffer.from(value))
      }
    }

    return Buffer.concat(chunks).toString('utf8')
  }

  if (body[Symbol.asyncIterator]) {
    const chunks = []

    for await (const chunk of body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }

    return Buffer.concat(chunks).toString('utf8')
  }

  throw new TypeError('Unsupported storage response body')
}

export class StorageService {
  constructor({
    client,
    commands,
    bucket = config.storage?.bucket || DEFAULT_BUCKET,
    endpoint = config.storage?.endpoint,
    region = config.storage?.region || 'us-east-1',
    accessKeyId = config.storage?.accessKeyId,
    secretAccessKey = config.storage?.secretAccessKey,
    forcePathStyle = config.storage?.forcePathStyle ?? true,
    now = () => new Date(),
  } = {}) {
    this.client = client
    this.commands = commands
    this.bucket = bucket
    this.endpoint = endpoint
    this.region = region
    this.accessKeyId = accessKeyId
    this.secretAccessKey = secretAccessKey
    this.forcePathStyle = forcePathStyle
    this.now = now
  }

  async getClient() {
    if (!this.client) {
      const { S3Client } = await loadAwsSdk()
      this.client = new S3Client({
        endpoint: this.endpoint,
        region: this.region,
        forcePathStyle: this.forcePathStyle,
        credentials:
          this.accessKeyId && this.secretAccessKey
            ? {
                accessKeyId: this.accessKeyId,
                secretAccessKey: this.secretAccessKey,
              }
            : undefined,
      })
    }

    return this.client
  }

  async getCommands() {
    if (!this.commands) {
      const { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } = await loadAwsSdk()
      this.commands = { DeleteObjectCommand, GetObjectCommand, PutObjectCommand }
    }

    return this.commands
  }

  assertBucket() {
    if (!this.bucket) {
      throw new Error('Submission storage bucket is not configured')
    }
  }

  async uploadCodeSubmission({ battleId, userId, problemId, code }) {
    if (typeof code !== 'string') {
      throw new TypeError('Submission code must be a string')
    }

    this.assertBucket()

    const key = createSubmissionKey({
      battleId,
      userId,
      problemId,
      now: this.now(),
    })
    const client = await this.getClient()
    const { PutObjectCommand } = await this.getCommands()

    await client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: code,
        ContentType: 'text/plain; charset=utf-8',
      }),
    )

    return { bucket: this.bucket, key }
  }

  async downloadSubmissionCode({ key, bucket = this.bucket }) {
    if (!key) {
      throw new Error('Submission key is required')
    }

    const client = await this.getClient()
    const { GetObjectCommand } = await this.getCommands()
    const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }))

    return streamToString(response.Body)
  }

  async deleteSubmissionCode({ key, bucket = this.bucket }) {
    if (!key) {
      throw new Error('Submission key is required')
    }

    const client = await this.getClient()
    const { DeleteObjectCommand } = await this.getCommands()

    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
  }
}

export const storageService = new StorageService()
