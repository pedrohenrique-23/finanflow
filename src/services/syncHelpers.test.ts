import test from 'node:test';
import assert from 'node:assert/strict';
import { hasRemoteCloudData } from './syncHelpers';

test('hasRemoteCloudData retorna false quando nuvem está vazia', () => {
  assert.equal(
    hasRemoteCloudData({
      remoteProfile: null,
      remoteEntities: {
        categories: [{ id: 'cat_1' }],
        creditCards: [],
        purchases: [],
        installments: [],
        transactions: [],
      },
    }),
    false
  );
});

test('hasRemoteCloudData retorna true quando já existem cartões ou movimentações na nuvem', () => {
  assert.equal(
    hasRemoteCloudData({
      remoteProfile: { onboarding_completed: false, initial_balance_cents: 0 },
      remoteEntities: {
        categories: [],
        creditCards: [{ id: 'card_1794608107902' }],
        transactions: [],
      },
    }),
    true
  );

  assert.equal(
    hasRemoteCloudData({
      remoteProfile: { onboarding_completed: true, initial_balance_cents: 0 },
      remoteEntities: { categories: [] },
    }),
    true
  );
});
