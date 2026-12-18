import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeLiveTailWithCachedDocs,
  mergeLiveWindowWithFullState,
  mergeNewlyCreatedStockPieces,
  reconcileAuthoritativeCollection,
  reconcileAuthoritativePieces,
  reconcileFullCatalogSnapshot,
  shouldFetchVariantPiecesForTags,
} from '../utils/firestoreSync';
import { sanitizeCode128BarcodeValue } from '../utils/sku';

test('reconcileFullCatalogSnapshot purges stale cached/deleted products & variants while preserving server, outbox, and recent local items', () => {
  const existing = [
    { id: 'prod-live', created_at: '2026-12-10T10:00:00.000Z' },
    { id: 'prod-page2', created_at: '2026-12-09T10:00:00.000Z' },
    { id: 'prod-deleted-on-other-device', created_at: '2026-12-01T10:00:00.000Z' },
    { id: 'prod-offline-outbox', created_at: '2026-12-10T11:00:00.000Z' },
    { id: 'prod-just-created-local', created_at: '2026-12-10T12:00:00.000Z' },
  ];

  const reconciled = reconcileFullCatalogSnapshot({
    existing,
    serverIds: new Set(['prod-live', 'prod-page2']),
    pendingOutboxIds: new Set(['prod-offline-outbox']),
    recentLocalIds: new Set(['prod-just-created-local']),
  });

  assert.deepEqual(
    reconciled.map(r => r.id),
    ['prod-just-created-local', 'prod-offline-outbox', 'prod-live', 'prod-page2']
  );
  assert.equal(
    reconciled.some(r => r.id === 'prod-deleted-on-other-device'),
    false
  );
});

test('mergeNewlyCreatedStockPieces adds newly created active pieces across devices without resurrecting SOLD UIDs', () => {
  const existing = [
    { uid: 'U-EXIST001', status: 'IN_STOCK', created_at: '2026-12-10T08:00:00.000Z' },
    { uid: 'U-SOLDNOW1', status: 'IN_STOCK', created_at: '2026-12-10T09:00:00.000Z' },
  ];

  const createdDocs = [
    { uid: 'U-NEW00001', status: 'IN_STOCK', created_at: '2026-12-10T10:00:00.000Z' },
    { uid: 'U-OLDSOLD1', status: 'IN_STOCK', created_at: '2026-12-10T10:01:00.000Z' },
    { uid: 'U-PENDING1', status: 'IN_STOCK', created_at: '2026-12-10T10:02:00.000Z' },
    { uid: 'U-SOLDNOW1', status: 'SOLD', created_at: '2026-12-10T09:00:00.000Z' },
  ];

  const res = mergeNewlyCreatedStockPieces({
    existing,
    createdDocs,
    pendingOutboxIds: new Set(['U-PENDING1']),
    knownNonActiveUids: new Set(['U-OLDSOLD1']),
  });

  assert.equal(res.changed, true);
  assert.deepEqual(
    res.addedActive.map(p => p.uid),
    ['U-NEW00001']
  );
  assert.deepEqual(
    res.next.map(p => p.uid).sort(),
    ['U-EXIST001', 'U-NEW00001']
  );
});

test('mergeLiveTailWithCachedDocs preserves cache only when offline and clears entire tail when authoritative server returns fewer than liveLimit', () => {
  const cached = [
    { id: 'log-1', created_at: '2026-12-10T10:00:00.000Z' },
    { id: 'log-ghost', created_at: '2026-12-10T09:00:00.000Z' },
  ];
  const live = [{ id: 'log-1', created_at: '2026-12-10T10:00:00.000Z' }];

  const offlineBoot = mergeLiveTailWithCachedDocs({
    liveDocs: live,
    cachedDocs: cached,
    liveLimit: 50,
    isAuthoritative: false,
  });
  assert.equal(offlineBoot.length, 2);

  const onlineServer = mergeLiveTailWithCachedDocs({
    liveDocs: live,
    cachedDocs: cached,
    liveLimit: 50,
    isAuthoritative: true,
  });
  assert.deepEqual(
    onlineServer.map(l => l.id),
    ['log-1']
  );
});

test('sanitizeCode128BarcodeValue converts Bangla/non-ASCII/spaced codes into valid ASCII Code-128 values', () => {
  assert.equal(sanitizeCode128BarcodeValue('U-7A3K9M2P'), 'U-7A3K9M2P');
  assert.equal(sanitizeCode128BarcodeValue('ARSHOD-PNJ-BLK-M'), 'ARSHOD-PNJ-BLK-M');

  const bnCode = sanitizeCode128BarcodeValue('ARSHOD-পাঞ্জাবি-L');
  assert.match(bnCode, /^[\x20-\x7E]+$/);
  assert.ok(bnCode.startsWith('ARSHOD-'));
  assert.ok(bnCode.endsWith('-L'));

  const spaced = sanitizeCode128BarcodeValue('  ARSHOD  REG  XL ');
  assert.equal(spaced, 'ARSHOD-REG-XL');
  assert.equal(sanitizeCode128BarcodeValue(''), '');
});

test('shouldFetchVariantPiecesForTags allows retrying once auth & cloud sync become ready instead of locking out forever', () => {
  // Blocked before auth/cloud sync, without creating any permanent lock
  assert.equal(
    shouldFetchVariantPiecesForTags({
      loadedCount: 0,
      stockQuantity: 4,
      hasFirebaseSession: false,
      isCloudSynced: true,
    }),
    false
  );
  assert.equal(
    shouldFetchVariantPiecesForTags({
      loadedCount: 0,
      stockQuantity: 4,
      hasFirebaseSession: true,
      isCloudSynced: false,
    }),
    false
  );

  // Immediately eligible once authenticated + online
  assert.equal(
    shouldFetchVariantPiecesForTags({
      loadedCount: 0,
      stockQuantity: 4,
      hasFirebaseSession: true,
      isCloudSynced: true,
    }),
    true
  );

  // Blocked while already in flight
  assert.equal(
    shouldFetchVariantPiecesForTags({
      loadedCount: 0,
      stockQuantity: 4,
      hasFirebaseSession: true,
      isCloudSynced: true,
      tracker: { lastSuccessQty: 0, syncedSession: true, inFlight: true },
    }),
    false
  );

  // Re-enabled if prior tracker belonged to an unsynced/offline session
  assert.equal(
    shouldFetchVariantPiecesForTags({
      loadedCount: 1,
      stockQuantity: 4,
      hasFirebaseSession: true,
      isCloudSynced: true,
      tracker: { lastSuccessQty: 1, syncedSession: false, inFlight: false },
    }),
    true
  );

  // Skipped once fetched for current stock qty, re-enabled when remote stock increases
  assert.equal(
    shouldFetchVariantPiecesForTags({
      loadedCount: 2,
      stockQuantity: 4,
      hasFirebaseSession: true,
      isCloudSynced: true,
      tracker: { lastSuccessQty: 4, syncedSession: true, inFlight: false },
    }),
    false
  );
  assert.equal(
    shouldFetchVariantPiecesForTags({
      loadedCount: 4,
      stockQuantity: 6,
      hasFirebaseSession: true,
      isCloudSynced: true,
      tracker: { lastSuccessQty: 4, syncedSession: true, inFlight: false },
    }),
    true
  );
});

test('mergeLiveWindowWithFullState preserves hydrated older items <= tailCutoffIso while dropping deleted tail ghosts', () => {
  const existing = [
    { id: 'v-live-1', created_at: '2026-12-14T12:00:00.000Z' },
    { id: 'v-deleted-in-tail', created_at: '2026-12-14T11:30:00.000Z' },
    { id: 'v-live-2', created_at: '2026-12-14T11:00:00.000Z' },
    { id: 'v-page2-same-ts', created_at: '2026-12-14T11:00:00.000Z' },
    { id: 'v-page2-older', created_at: '2026-12-14T09:00:00.000Z' },
    { id: 'v-pending', created_at: '2026-12-14T11:45:00.000Z' },
  ];

  // Full live window (liveLimit = 2): v-deleted-in-tail (> 11:00) is dropped, #51+ items <= 11:00 stay intact
  const mergedFullWindow = mergeLiveWindowWithFullState({
    liveDocs: [
      { id: 'v-live-1', created_at: '2026-12-14T12:00:00.000Z' },
      { id: 'v-live-2', created_at: '2026-12-14T11:00:00.000Z' },
    ],
    existingDocs: existing,
    liveLimit: 2,
    isAuthoritative: true,
    pendingOutboxIds: new Set(['v-pending']),
  });

  assert.deepEqual(
    mergedFullWindow.map(v => v.id),
    ['v-live-1', 'v-pending', 'v-live-2', 'v-page2-same-ts', 'v-page2-older']
  );

  // When server returns fewer docs than liveLimit, all non-pending ghosts are wiped cleanly
  const mergedSmallDb = mergeLiveWindowWithFullState({
    liveDocs: [{ id: 'v-live-1', created_at: '2026-12-14T12:00:00.000Z' }],
    existingDocs: existing,
    liveLimit: 50,
    isAuthoritative: true,
    pendingOutboxIds: new Set(['v-pending']),
  });

  assert.deepEqual(
    mergedSmallDb.map(v => v.id),
    ['v-live-1', 'v-pending']
  );
});

test('reconcileAuthoritativeCollection converges stale cached browser and fresh Incognito session to identical server truth', () => {
  const serverDocs = [
    { id: 'p-1', created_at: '2026-12-14T10:00:00.000Z', updated_at: '2026-12-14T12:00:00.000Z', name: 'Server Updated' },
    { id: 'p-2', created_at: '2026-12-10T10:00:00.000Z', updated_at: '2026-12-10T10:00:00.000Z', name: 'Page 2 Item' },
  ];
  const staleBrowserCache = [
    { id: 'p-1', created_at: '2026-12-14T10:00:00.000Z', updated_at: '2026-12-14T10:00:00.000Z', name: 'Stale Local' },
    { id: 'p-ghost', created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z', name: 'Deleted Elsewhere' },
  ];

  const reconciledCached = reconcileAuthoritativeCollection({
    serverDocs,
    existing: staleBrowserCache,
  });
  const reconciledIncognito = reconcileAuthoritativeCollection({
    serverDocs,
    existing: [],
  });

  assert.deepEqual(reconciledCached, reconciledIncognito);
  assert.equal(reconciledCached[0]?.name, 'Server Updated');
});

test('reconcileAuthoritativePieces drops sold/removed ghosts while keeping pending outbox and fresh local mints', () => {
  const serverActivePieces = [
    { uid: 'U-SERVER1', status: 'IN_STOCK', created_at: '2026-12-14T10:00:00.000Z' },
  ];
  const existing = [
    { uid: 'U-SERVER1', status: 'IN_STOCK', created_at: '2026-12-14T10:00:00.000Z' },
    { uid: 'U-SOLDOTHER', status: 'IN_STOCK', created_at: '2026-12-14T09:00:00.000Z' },
    { uid: 'U-PENDING1', status: 'IN_STOCK', created_at: '2026-12-14T11:00:00.000Z' },
    { uid: 'U-FRESH1', status: 'IN_STOCK', created_at: '2026-12-14T11:30:00.000Z' },
  ];

  const next = reconcileAuthoritativePieces({
    serverActivePieces,
    existing,
    pendingOutboxIds: new Set(['U-PENDING1']),
    recentLocalMintedUids: new Set(['U-FRESH1']),
  });

  assert.deepEqual(
    next.map(p => p.uid),
    ['U-FRESH1', 'U-PENDING1', 'U-SERVER1']
  );
});

