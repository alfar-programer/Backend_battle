import test from 'node:test'
import assert from 'node:assert'
import * as ratingService from './rating.service.js'

test('Rating Service - expectedScore', () => {
  // Equal ratings
  assert.strictEqual(ratingService.expectedScore(1000, 1000), 0.5)
  
  // Player A much stronger
  const scoreA = ratingService.expectedScore(2000, 1000)
  assert.ok(scoreA > 0.9)
  
  // Player B much stronger
  const scoreB = ratingService.expectedScore(1000, 2000)
  assert.ok(scoreB < 0.1)
})

test('Rating Service - computeNewRating (K-Factor selection)', () => {
  const config = { kFactor: 32, provisionalGames: 10, provisionalKFactor: 64 }
  
  // Provisional player (few games) should have high delta
  const provisional = ratingService.computeNewRating(1200, 5, 0.5, 1, config)
  assert.strictEqual(provisional, 1232) // delta = 64 * (1 - 0.5) = 32
  
  // Standard player should have normal delta
  const standard = ratingService.computeNewRating(1200, 15, 0.5, 1, config)
  assert.strictEqual(standard, 1216) // delta = 32 * (1 - 0.5) = 16
})

test('Rating Service - computeNewRating (Draw)', () => {
  const config = { kFactor: 32, provisionalGames: 10, provisionalKFactor: 64 }
  const result = ratingService.computeNewRating(1000, 20, 0.5, 0.5, config)
  assert.strictEqual(result, 1000) // No change if expected matches actual
})
