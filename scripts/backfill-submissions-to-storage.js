import { backfillInlineSubmissions } from '../src/services/submission-backfill.service.js'
import { disconnectDatabase } from '../src/database/index.js'

try {
  const result = await backfillInlineSubmissions()

  console.log(
    `Submission storage backfill complete: scanned=${result.scanned}, migrated=${result.migrated}, failed=${result.failed}`,
  )
} finally {
  await disconnectDatabase()
}
