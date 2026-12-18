import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFLINE_OUTBOX_STORAGE_KEY,
  isOfflineOrTransientWriteError,
  readOfflineOutbox,
  writeOfflineOutbox,
  enqueueOfflineOutboxOps,
  removeOfflineOutboxOpsById,
  clearOfflineOutbox,
  getPendingOutboxIdsForCollection,
  persistVariantStockDeltas,
  mergeOfflineBootList,
  runWithOfflineOutboxLock,
  sortOfflineOutboxOps,
  STORE_CACHE_EPOCH_KEY,
  applyStoreCacheEpochCleanup,
  isLegacyFirestoreIndexedDbName,
  pruneStaleOfflineOutboxOps,
  OFFLINE_OUTBOX_MAX_AGE_MS,
  type OfflineOutboxOp,
  type VariantStockDeltaOp,
} from './offlinePersistence';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

test('isOfflineOrTransientWriteError classifies offline and transient Firestore errors', () => {
  assert.equal(
    isOfflineOrTransientWriteError({ code: 'unavailable', message: 'The client is offline.' }),
    true
  );
  assert.equal(
    isOfflineOrTransientWriteError({ code: 'deadline-exceeded', message: 'Request timed out' }),
    true
  );
  assert.equal(
    isOfflineOrTransientWriteError(new Error('Failed to get document because the client is offline.')),
    true
  );
  assert.equal(
    isOfflineOrTransientWriteError(new Error('Transaction failed because client is offline')),
    true
  );
  assert.equal(
    isOfflineOrTransientWriteError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }),
    false
  );
  assert.equal(
    isOfflineOrTransientWriteError({ code: 'invalid-argument', message: 'Invalid field' }),
    false
  );
});

test('offline outbox deduplicates, tracks pending IDs per collection, and removes completed ops', () => {
  const storage = createMemoryStorage();
  const op1: OfflineOutboxOp = {
    opId: 'set-1',
    kind: 'set',
    col: 'inventory_logs',
    id: 'log-101',
    data: { id: 'log-101', action: 'SALE' },
    createdAtMs: 1000,
  };
  const op2: OfflineOutboxOp = {
    opId: 'vdelta-1',
    kind: 'variant_delta',
    variantId: 'var-5',
    delta: -2,
    updatedAt: '2026-12-08T10:00:00.000Z',
    createdAtMs: 1001,
  };
  const op3: OfflineOutboxOp = {
    opId: 'upd-1',
    kind: 'update',
    col: 'due_records',
    id: 'due-9',
    data: { paid_amount_bdt: 500 },
    createdAtMs: 1002,
  };

  enqueueOfflineOutboxOps([op1, op2, op1], storage);
  enqueueOfflineOutboxOps([op3], storage);

  const loaded = readOfflineOutbox(storage);
  assert.equal(loaded.length, 3);
  assert.ok(storage.getItem(OFFLINE_OUTBOX_STORAGE_KEY));

  assert.deepEqual(Array.from(getPendingOutboxIdsForCollection('inventory_logs', storage)), ['log-101']);
  assert.deepEqual(Array.from(getPendingOutboxIdsForCollection('variants', storage)), ['var-5']);
  assert.deepEqual(Array.from(getPendingOutboxIdsForCollection('due_records', storage)), ['due-9']);

  removeOfflineOutboxOpsById(['set-1', 'vdelta-1'], storage);
  assert.deepEqual(
    readOfflineOutbox(storage).map(o => o.opId),
    ['upd-1']
  );

  clearOfflineOutbox(storage);
  assert.equal(readOfflineOutbox(storage).length, 0);
  assert.equal(storage.getItem(OFFLINE_OUTBOX_STORAGE_KEY), null);

  writeOfflineOutbox([op1], storage);
  assert.equal(readOfflineOutbox(storage).length, 1);
});

test('persistVariantStockDeltas uses transaction when online and authenticated with persistent cache', async () => {
  const deltas: VariantStockDeltaOp[] = [
    { variantId: 'var-1', delta: -1, updatedAt: '2026-12-08T10:00:00.000Z' },
  ];
  let txCalled = 0;
  let incCalled = 0;
  let outboxCalled = 0;

  const outcome = await persistVariantStockDeltas({
    deltas,
    isOnline: true,
    hasFirebaseSession: true,
    isPersistentCacheEnabled: true,
    runTransactionFn: async () => {
      txCalled += 1;
    },
    applyIncrementFallbackFn: async () => {
      incCalled += 1;
    },
    enqueueOutboxFn: () => {
      outboxCalled += 1;
    },
  });

  assert.equal(outcome, 'TRANSACTION');
  assert.equal(txCalled, 1);
  assert.equal(incCalled, 0);
  assert.equal(outboxCalled, 0);
});

test('persistVariantStockDeltas skips transaction and queues increment when offline with active session', async () => {
  const deltas: VariantStockDeltaOp[] = [
    { variantId: 'var-1', delta: 5, updatedAt: '2026-12-08T10:05:00.000Z', wholesalePrice: 850 },
  ];
  let txCalled = 0;
  let incCalled = 0;
  let outboxCalled = 0;

  const outcome = await persistVariantStockDeltas({
    deltas,
    isOnline: false,
    hasFirebaseSession: true,
    isPersistentCacheEnabled: true,
    runTransactionFn: async () => {
      txCalled += 1;
    },
    applyIncrementFallbackFn: async items => {
      incCalled += items.length;
    },
    enqueueOutboxFn: () => {
      outboxCalled += 1;
    },
  });

  assert.equal(outcome, 'INCREMENT_QUEUED');
  assert.equal(txCalled, 0);
  assert.equal(incCalled, 1);
  assert.equal(outboxCalled, 0);
});

test('persistVariantStockDeltas falls back to increment when online transaction drops offline mid-flight', async () => {
  const deltas: VariantStockDeltaOp[] = [
    { variantId: 'var-2', delta: -3, updatedAt: '2026-12-08T10:10:00.000Z' },
  ];
  let incCalled = 0;
  let outboxCalled = 0;

  const outcome = await persistVariantStockDeltas({
    deltas,
    isOnline: true,
    hasFirebaseSession: true,
    isPersistentCacheEnabled: true,
    runTransactionFn: async () => {
      const err = new Error('Failed to get document because the client is offline.') as Error & { code?: string };
      err.code = 'unavailable';
      throw err;
    },
    applyIncrementFallbackFn: async () => {
      incCalled += 1;
    },
    enqueueOutboxFn: () => {
      outboxCalled += 1;
    },
  });

  assert.equal(outcome, 'INCREMENT_QUEUED');
  assert.equal(incCalled, 1);
  assert.equal(outboxCalled, 0);
});

test('persistVariantStockDeltas uses transaction when online in Incognito (memoryLocalCache) and queues outbox only when offline without persistence or unauthenticated', async () => {
  const deltas: VariantStockDeltaOp[] = [
    { variantId: 'var-3', delta: -1, updatedAt: '2026-12-08T10:15:00.000Z' },
  ];

  // 1. Online Incognito (isPersistentCacheEnabled: false) MUST still commit live via Firestore transaction
  let txCountOnlineIncognito = 0;
  let outboxOnlineIncognito = 0;
  const outcomeOnlineIncognito = await persistVariantStockDeltas({
    deltas,
    isOnline: true,
    hasFirebaseSession: true,
    isPersistentCacheEnabled: false,
    runTransactionFn: async () => {
      txCountOnlineIncognito += 1;
    },
    applyIncrementFallbackFn: async () => {
      throw new Error('should not fall back when online transaction succeeds');
    },
    enqueueOutboxFn: items => {
      outboxOnlineIncognito += items.length;
    },
  });
  assert.equal(outcomeOnlineIncognito, 'TRANSACTION');
  assert.equal(txCountOnlineIncognito, 1);
  assert.equal(outboxOnlineIncognito, 0);

  // 2. No Firebase session -> queue in outbox
  let outboxCount1 = 0;
  const outcomeNoSession = await persistVariantStockDeltas({
    deltas,
    isOnline: false,
    hasFirebaseSession: false,
    isPersistentCacheEnabled: true,
    runTransactionFn: async () => {
      throw new Error('should not run');
    },
    applyIncrementFallbackFn: async () => {
      throw new Error('should not run');
    },
    enqueueOutboxFn: items => {
      outboxCount1 += items.length;
    },
  });

  assert.equal(outcomeNoSession, 'OUTBOX_QUEUED');
  assert.equal(outboxCount1, 1);

  // 3. Offline without persistent IndexedDB cache -> queue in outbox
  let outboxCount2 = 0;
  const outcomeOfflineNoPersist = await persistVariantStockDeltas({
    deltas,
    isOnline: false,
    hasFirebaseSession: true,
    isPersistentCacheEnabled: false,
    runTransactionFn: async () => {
      throw new Error('should not run');
    },
    applyIncrementFallbackFn: async () => {
      throw new Error('should not run');
    },
    enqueueOutboxFn: items => {
      outboxCount2 += items.length;
    },
  });

  assert.equal(outcomeOfflineNoPersist, 'OUTBOX_QUEUED');
  assert.equal(outboxCount2, 1);
});

test('sortOfflineOutboxOps drains FIFO chronologically with deterministic kind priority on equal timestamps', () => {
  const ops: OfflineOutboxOp[] = [
    { opId: 'del-later', kind: 'delete', col: 'variants', id: 'v1', createdAtMs: 2000 },
    { opId: 'vdelta-tie', kind: 'variant_delta', variantId: 'v1', delta: -1, updatedAt: '2026-12-14T10:00:00Z', createdAtMs: 1000 },
    { opId: 'del-tie', kind: 'delete', col: 'stock_pieces', id: 'U-1', createdAtMs: 1000 },
    { opId: 'upd-tie', kind: 'update', col: 'variants', id: 'v1', data: { price: 900 }, createdAtMs: 1000 },
    { opId: 'set-tie', kind: 'set', col: 'variants', id: 'v1', data: { id: 'v1' }, createdAtMs: 1000 },
  ];

  const sorted = sortOfflineOutboxOps(ops);
  assert.deepEqual(
    sorted.map(o => o.opId),
    ['set-tie', 'upd-tie', 'vdelta-tie', 'del-tie', 'del-later']
  );
});

test('mergeOfflineBootList preserves localStorage records on empty/stale fromCache and protects pending outbox IDs', () => {
  const localRecords = [
    { id: 'log-local-1', created_at: '2026-12-08T10:00:00.000Z', updated_at: '2026-12-08T10:20:00.000Z', note: 'offline sale' },
    { id: 'log-shared', created_at: '2026-12-08T09:00:00.000Z', updated_at: '2026-12-08T10:10:00.000Z', note: 'newer local' },
  ];

  // 1. Empty fromCache snapshot never wipes hydrated local records
  const afterEmptyCache = mergeOfflineBootList({
    existing: localRecords,
    incoming: [],
    fromCache: true,
  });
  assert.equal(afterEmptyCache.length, 2);

  // 2. Partial/older fromCache merges newer local timestamps and keeps local-only items
  const afterStaleCache = mergeOfflineBootList({
    existing: localRecords,
    incoming: [
      { id: 'log-shared', created_at: '2026-12-08T09:00:00.000Z', updated_at: '2026-12-08T09:00:00.000Z', note: 'stale cached' },
      { id: 'log-cached-only', created_at: '2026-12-08T08:00:00.000Z', updated_at: '2026-12-08T08:00:00.000Z', note: 'from indexeddb' },
    ],
    fromCache: true,
  });
  assert.equal(afterStaleCache.length, 3);
  assert.equal(afterStaleCache.find(r => r.id === 'log-shared')?.note, 'newer local');

  // 3. Authoritative server snapshot keeps pending outbox records while adopting server state for synced docs
  const afterServer = mergeOfflineBootList({
    existing: localRecords,
    incoming: [
      { id: 'log-shared', created_at: '2026-12-08T09:00:00.000Z', updated_at: '2026-12-08T10:30:00.000Z', note: 'from server' },
    ],
    fromCache: false,
    pendingOutboxIds: new Set(['log-local-1']),
  });
  assert.deepEqual(
    afterServer.map(r => r.id),
    ['log-local-1', 'log-shared']
  );
  assert.equal(afterServer.find(r => r.id === 'log-shared')?.note, 'from server');
});

test('runWithOfflineOutboxLock executes task cleanly and returns result', async () => {
  const outcome = await runWithOfflineOutboxLock(async () => 'flushed-ok');
  assert.equal(outcome.acquired, true);
  assert.equal(outcome.result, 'flushed-ok');
});

test('applyStoreCacheEpochCleanup clears stale store keys once per epoch and preserves offline outbox', () => {
  const storage = createMemoryStorage();
  storage.setItem('store_pos_products_v2', '[{"id":"stale"}]');
  storage.setItem('store_pos_variants_v2', '[{"id":"stale-v"}]');
  storage.setItem(OFFLINE_OUTBOX_STORAGE_KEY, '[{"opId":"keep-me"}]');

  const ranFirst = applyStoreCacheEpochCleanup({
    storage,
    keysToClear: ['store_pos_products_v2', 'store_pos_variants_v2', OFFLINE_OUTBOX_STORAGE_KEY],
  });
  assert.equal(ranFirst, true);
  assert.equal(storage.getItem(STORE_CACHE_EPOCH_KEY), '1');
  assert.equal(storage.getItem('store_pos_products_v2'), null);
  assert.equal(storage.getItem('store_pos_variants_v2'), null);
  assert.equal(storage.getItem(OFFLINE_OUTBOX_STORAGE_KEY), '[{"opId":"keep-me"}]');

  // Re-populate after fresh sync; second run in same epoch must not wipe fresh cache
  storage.setItem('store_pos_products_v2', '[{"id":"fresh"}]');
  const ranSecond = applyStoreCacheEpochCleanup({
    storage,
    keysToClear: ['store_pos_products_v2', 'store_pos_variants_v2'],
  });
  assert.equal(ranSecond, false);
  assert.equal(storage.getItem('store_pos_products_v2'), '[{"id":"fresh"}]');
});

test('isLegacyFirestoreIndexedDbName matches ONLY Firestore local caches and preserves Firebase Auth DB', () => {
  assert.equal(
    isLegacyFirestoreIndexedDbName('firestore/[DEFAULT]/gen-lang-client-0000000000/store-inventory/main'),
    true
  );
  assert.equal(isLegacyFirestoreIndexedDbName('firestore/[DEFAULT]/project/main'), true);
  assert.equal(isLegacyFirestoreIndexedDbName('firebaseLocalStorageDb'), false);
  assert.equal(isLegacyFirestoreIndexedDbName('firebase-heartbeat-database'), false);
  assert.equal(isLegacyFirestoreIndexedDbName('firebase-installations-database'), false);
  assert.equal(isLegacyFirestoreIndexedDbName(''), false);
  assert.equal(isLegacyFirestoreIndexedDbName(undefined), false);
});

test('pruneStaleOfflineOutboxOps and readOfflineOutbox automatically discard >24h expired ops while keeping recent offline ops', () => {
  const now = Date.now();
  const expiredOp: OfflineOutboxOp = {
    opId: 'stale-48h',
    kind: 'variant_delta',
    variantId: 'var-old',
    delta: -1,
    updatedAt: new Date(now - 48 * 60 * 60 * 1000).toISOString(),
    createdAtMs: now - 48 * 60 * 60 * 1000,
  };
  const recentOp: OfflineOutboxOp = {
    opId: 'fresh-10m',
    kind: 'variant_delta',
    variantId: 'var-fresh',
    delta: -1,
    updatedAt: new Date(now - 10 * 60 * 1000).toISOString(),
    createdAtMs: now - 10 * 60 * 1000,
  };

  const pruned = pruneStaleOfflineOutboxOps([expiredOp, recentOp], now, OFFLINE_OUTBOX_MAX_AGE_MS);
  assert.deepEqual(
    pruned.map(op => op.opId),
    ['fresh-10m']
  );

  // readOfflineOutbox also self-heals localStorage so stale ops never block live Firestore updates
  const storage = createMemoryStorage();
  writeOfflineOutbox([expiredOp, recentOp], storage);
  const loaded = readOfflineOutbox(storage);
  assert.deepEqual(
    loaded.map(op => op.opId),
    ['fresh-10m']
  );
  // Persisted storage should now only contain the fresh op
  const rawAfter = JSON.parse(storage.getItem(OFFLINE_OUTBOX_STORAGE_KEY) || '[]');
  assert.equal(rawAfter.length, 1);
  assert.equal(rawAfter[0].opId, 'fresh-10m');
});

