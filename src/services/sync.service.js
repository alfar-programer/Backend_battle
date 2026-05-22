import prisma from '../database/index.js'

export const DEFAULT_RATING_TIERS = [
  { name: 'Bronze', min: 0 },
  { name: 'Silver', min: 800 },
  { name: 'Gold', min: 1200 },
  { name: 'Platinum', min: 1600 },
  { name: 'Diamond', min: 2000 },
  { name: 'Master', min: 2400 },
]

export const deriveTier = (rating, tiers = DEFAULT_RATING_TIERS) => {
  const normalizedRating = Number.isFinite(Number(rating)) ? Number(rating) : 0
  let derivedTier = tiers[0].name

  for (const tier of tiers) {
    if (normalizedRating >= tier.min) {
      derivedTier = tier.name
    }
  }

  return derivedTier
}

export class RatingSyncService {
  constructor({
    prisma: prismaClient = prisma,
    getCurrentSeason = () => Number.parseInt(process.env.RATING_SEASON, 10) || 1,
    tiers = DEFAULT_RATING_TIERS,
  } = {}) {
    this.prisma = prismaClient
    this.getCurrentSeason = getCurrentSeason
    this.tiers = tiers
  }

  async syncUserRank(userId, { season = this.getCurrentSeason() } = {}) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, rating: true, deletedAt: true },
    })

    if (!user || user.deletedAt) {
      return null
    }

    const tier = deriveTier(user.rating, this.tiers)

    return this.prisma.rank.upsert({
      where: { userId_season: { userId: user.id, season } },
      create: {
        userId: user.id,
        season,
        rating: user.rating,
        tier,
      },
      update: {
        rating: user.rating,
        tier,
      },
    })
  }

  async syncUsersAfterBattle(userIds, options = {}) {
    const uniqueUserIds = [...new Set(userIds.filter(Boolean))]
    const results = await Promise.allSettled(
      uniqueUserIds.map((userId) => this.syncUserRank(userId, options)),
    )

    return results.map((result, index) => ({
      userId: uniqueUserIds[index],
      ok: result.status === 'fulfilled',
      value: result.status === 'fulfilled' ? result.value : undefined,
      error: result.status === 'rejected' ? result.reason : undefined,
    }))
  }
}

export const ratingSyncService = new RatingSyncService()
