import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAMPLE_BARCODE_VALUE,
  isSampleBarcode,
  generateUniquePieceUid,
  mintStockPieces,
  backfillMissingPiecesForVariants,
  reconcilePiecesOnStockChange,
} from './pieceUid';
import { StockPiece, Variant } from '../types/inventory';

const sampleVariant = (id: string, sku: string, stock: number): Variant => ({
  id,
  product_id: 'prod-1',
  sku,
  size: 'M',
  color: '',
  price: 3200,
  wholesale_price: 2000,
  stock_quantity: stock,
  min_stock_alert: 3,
  created_at: '2026-11-26T00:00:00.000Z',
});

test('generateUniquePieceUid outputs strict U-XXXXXX format and never repeats used codes', () => {
  const used = new Set<string>(['U-7K2M9X', 'U-2A3B4C']);
  const generated = new Set<string>();

  for (let i = 0; i < 5000; i++) {
    const uid = generateUniquePieceUid(used);
    assert.match(uid, /^U-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    assert.equal(generated.has(uid), false);
    assert.equal(uid === 'U-7K2M9X' || uid === 'U-2A3B4C', false);
    generated.add(uid);
  }

  assert.equal(generated.size, 5000);
  assert.equal(used.size, 5002);
});

test('isSampleBarcode detects sample/dummy barcode values cleanly', () => {
  assert.equal(isSampleBarcode(SAMPLE_BARCODE_VALUE), true);
  assert.equal(isSampleBarcode('sample-000000'), true);
  assert.equal(isSampleBarcode('SAMPLE-123'), true);
  assert.equal(isSampleBarcode('U-7K2M9X'), false);
  assert.equal(isSampleBarcode('ARSHOD-PNJ-M'), false);
});

test('backfillMissingPiecesForVariants is idempotent and enforces 1:1 active piece count', () => {
  const variants: Variant[] = [
    sampleVariant('v1', 'ARSHOD-PNJ-S', 2),
    sampleVariant('v2', 'ARSHOD-PNJ-M', 4),
    sampleVariant('v3', 'ARSHOD-PNJ-L', 0),
  ];

  const used = new Set<string>();
  const firstRun = backfillMissingPiecesForVariants(variants, [], used);
  assert.equal(firstRun.changed, true);
  assert.equal(firstRun.addedPieces.length, 6);
  assert.equal(firstRun.nextPieces.length, 6);
  assert.equal(firstRun.nextPieces.filter(p => p.variant_id === 'v1' && p.status === 'IN_STOCK').length, 2);
  assert.equal(firstRun.nextPieces.filter(p => p.variant_id === 'v2' && p.status === 'IN_STOCK').length, 4);
  assert.equal(firstRun.nextPieces.filter(p => p.variant_id === 'v3' && p.status === 'IN_STOCK').length, 0);

  // Running backfill a second time must mint 0 additional pieces
  const secondRun = backfillMissingPiecesForVariants(variants, firstRun.nextPieces, used);
  assert.equal(secondRun.changed, false);
  assert.equal(secondRun.addedPieces.length, 0);
  assert.equal(secondRun.nextPieces.length, 6);
});

test('reconcilePiecesOnStockChange removes exact scanned piece on sale and blocks UID reuse on restock', () => {
  const v = sampleVariant('v1', 'ARSHOD-PNJ-M', 3);
  const used = new Set<string>();
  const initialPieces: StockPiece[] = mintStockPieces({
    variantId: v.id,
    productId: v.product_id,
    sku: v.sku,
    count: 3,
    source: 'INITIAL',
    usedUids: used,
  });

  const targetUid = initialPieces[1].uid;

  // 1. Sell exact scanned piece (middle piece)
  const saleRes = reconcilePiecesOnStockChange({
    variant: { ...v, stock_quantity: 2 },
    newStock: 2,
    changeAmount: -1,
    type: 'SALE',
    pieces: initialPieces,
    usedUids: used,
    targetPieceUid: targetUid,
    receiptNumber: 'REC-123456',
  });

  assert.equal(saleRes.removedPieces.length, 1);
  assert.equal(saleRes.removedPieces[0].uid, targetUid);
  assert.equal(saleRes.removedPieces[0].status, 'SOLD');
  assert.equal(saleRes.removedPieces[0].receipt_number, 'REC-123456');

  const activeAfterSale = saleRes.nextPieces.filter(p => p.variant_id === 'v1' && p.status === 'IN_STOCK');
  assert.equal(activeAfterSale.length, 2);
  assert.equal(activeAfterSale.some(p => p.uid === targetUid), false);

  // 2. Restock +2 pieces: must mint 2 brand-new UIDs never matching any previous or sold UID
  const restockRes = reconcilePiecesOnStockChange({
    variant: { ...v, stock_quantity: 4 },
    newStock: 4,
    changeAmount: 2,
    type: 'RESTOCK',
    pieces: saleRes.nextPieces,
    usedUids: used,
  });

  assert.equal(restockRes.addedPieces.length, 2);
  assert.ok(restockRes.addedPieces.every(p => p.source === 'RESTOCK' && p.status === 'IN_STOCK'));
  assert.equal(restockRes.addedPieces.some(p => p.uid === targetUid), false);

  const activeAfterRestock = restockRes.nextPieces.filter(p => p.variant_id === 'v1' && p.status === 'IN_STOCK');
  assert.equal(activeAfterRestock.length, 4);

  // All 5 historical + active UIDs must be distinct
  const allUids = restockRes.nextPieces.map(p => p.uid);
  assert.equal(new Set(allUids).size, 5);
});

test('reconcilePiecesOnStockChange handles multi-unit sale with scanned piece + FIFO remainder', () => {
  const v = sampleVariant('v1', 'ARSHOD-PNJ-L', 4);
  const used = new Set<string>();
  const initialPieces = mintStockPieces({
    variantId: v.id,
    productId: v.product_id,
    sku: v.sku,
    count: 4,
    source: 'INITIAL',
    usedUids: used,
  });

  const scannedUid = initialPieces[3].uid;
  const res = reconcilePiecesOnStockChange({
    variant: { ...v, stock_quantity: 2 },
    newStock: 2,
    changeAmount: -2,
    type: 'SALE',
    pieces: initialPieces,
    usedUids: used,
    targetPieceUid: scannedUid,
  });

  assert.equal(res.removedPieces.length, 2);
  const removedUidSet = new Set(res.removedPieces.map(p => p.uid));
  assert.equal(removedUidSet.has(scannedUid), true);
  assert.equal(removedUidSet.has(initialPieces[0].uid), true); // FIFO oldest remaining
  assert.equal(res.nextPieces.filter(p => p.status === 'IN_STOCK').length, 2);
});
