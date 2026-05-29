import { config } from '../config/app.js'

/**
 * Judge0 language IDs — pinned to specific runtime versions (PRD-04 R1).
 * These values must match the Judge0 CE instance's installed language set.
 */
export const LANGUAGE_IDS = {
  JAVASCRIPT: 63, // Node.js 18.x
  PYTHON: 71,     // Python 3.10
  TYPESCRIPT: 76, // TypeScript 5.x (ts-node)
  GO: 60,         // Go 1.21
  RUST: 73,       // Rust 1.75
  JAVA: 62,       // OpenJDK 17
}

/**
 * Maps the Prisma Language enum to a Judge0 language ID.
 * @param {string} language — Prisma Language enum value
 * @returns {number}
 */
export const getLanguageId = (language) => {
  const id = LANGUAGE_IDS[language?.toUpperCase()]
  if (!id) {
    throw new Error(`Unsupported language: ${language}`)
  }
  return id
}

/**
 * Pure HTTP client for the Judge0 CE REST API.
 * No DB, no Redis, no Socket.IO — boundary-safe (ADR-01).
 */
export class ExecutionService {
  constructor({
    baseUrl = config.judge0?.url,
    apiKey = config.judge0?.apiKey,
    fetch: fetchFn = globalThis.fetch,
  } = {}) {
    if (!baseUrl) {
      throw new Error('JUDGE0_URL is required')
    }
    this.baseUrl = baseUrl.replace(/\/$/, '')
    this.apiKey = apiKey
    this.fetch = fetchFn
  }

  _headers() {
    const headers = { 'Content-Type': 'application/json' }
    if (this.apiKey) {
      headers['X-Auth-Token'] = this.apiKey
    }
    return headers
  }

  /**
   * Submit source code to Judge0 for execution.
   *
   * @param {{ languageId: number, sourceCode: string, stdin?: string }} opts
   * @returns {Promise<string>} Judge0 submission token
   */
  async submitCode({ languageId, sourceCode, stdin = '' }) {
    const encoded = Buffer.from(sourceCode).toString('base64')
    const stdinEncoded = stdin ? Buffer.from(stdin).toString('base64') : ''

    const res = await this.fetch(
      `${this.baseUrl}/submissions?base64_encoded=true&wait=false`,
      {
        method: 'POST',
        headers: this._headers(),
        body: JSON.stringify({
          language_id: languageId,
          source_code: encoded,
          stdin: stdinEncoded,
        }),
      },
    )

    if (!res.ok) {
      const text = await res.text()
      throw new Error(`Judge0 submit failed (${res.status}): ${text}`)
    }

    const json = await res.json()
    if (!json.token) {
      throw new Error('Judge0 did not return a submission token')
    }
    return json.token
  }

  /**
   * Fetch the result of a previously submitted Judge0 job.
   *
   * @param {string} token — Judge0 submission token
   * @returns {Promise<{ statusId: number, description: string, stdout: string|null, stderr: string|null, compileOutput: string|null, time: number|null, memory: number|null }>}
   */
  async getSubmission(token) {
    const res = await this.fetch(
      `${this.baseUrl}/submissions/${token}?base64_encoded=true`,
      { headers: this._headers() },
    )

    if (!res.ok) {
      throw new Error(`Judge0 getSubmission failed (${res.status})`)
    }

    const json = await res.json()

    const decode = (b64) =>
      b64 ? Buffer.from(b64, 'base64').toString('utf8') : null

    return {
      statusId: json.status?.id,
      description: json.status?.description,
      stdout: decode(json.stdout),
      stderr: decode(json.stderr),
      compileOutput: decode(json.compile_output),
      time: json.time ? Number.parseFloat(json.time) : null,
      memory: json.memory ?? null,
    }
  }
}

export const executionService = new ExecutionService()
