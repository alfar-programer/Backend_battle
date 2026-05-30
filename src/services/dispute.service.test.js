import test from 'node:test'
import assert from 'node:assert'
import * as disputeService from './dispute.service.js'

test('Dispute Service - openDispute (Mock)', async () => {
  let updated = false
  const mockPrisma = {
    battle: {
      findUnique: async () => ({
        id: 'b1',
        status: 'COMPLETED',
        player1Id: 'u1',
        player2Id: 'u2'
      }),
      update: async ({ where, data }) => {
        assert.strictEqual(where.id, 'b1')
        assert.strictEqual(data.status, 'DISPUTED')
        assert.strictEqual(data.disputeReason, 'Reason')
        updated = true
        return { id: 'b1' }
      }
    }
  }
  
  await disputeService.openDispute({ 
    prisma: mockPrisma, 
    battleId: 'b1', 
    disputedBy: 'u1', 
    reason: 'Reason' 
  })
  assert.ok(updated)
})
