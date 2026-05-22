import prisma from '../database/index.js'
import { storageService } from './storage.service.js'

const DEFAULT_BATCH_SIZE = 100

export const backfillInlineSubmissions = async ({
  prisma: prismaClient = prisma,
  storage = storageService,
  batchSize = DEFAULT_BATCH_SIZE,
  logger = console,
} = {}) => {
  const totals = { scanned: 0, migrated: 0, failed: 0 }
  let hasMore = true

  while (hasMore) {
    const submissions = await prismaClient.submission.findMany({
      where: { code: { not: null }, submissionKey: null, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      take: batchSize,
      select: {
        id: true,
        battleId: true,
        userId: true,
        problemId: true,
        code: true,
      },
    })

    if (submissions.length === 0) {
      hasMore = false
      continue
    }

    for (const submission of submissions) {
      totals.scanned += 1

      try {
        const { bucket, key } = await storage.uploadCodeSubmission({
          battleId: submission.battleId,
          userId: submission.userId,
          problemId: submission.problemId,
          code: submission.code,
        })

        await prismaClient.submission.update({
          where: { id: submission.id },
          data: { submissionBucket: bucket, submissionKey: key },
        })

        totals.migrated += 1
      } catch (error) {
        totals.failed += 1
        logger.error?.(`Failed to backfill submission ${submission.id}: ${error.message}`)
      }
    }
  }

  return totals
}
