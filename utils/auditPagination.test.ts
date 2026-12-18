import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIT_PAGE_SIZE,
  buildVisiblePageTokens,
  clampPageNumber,
  computePageRange,
  computeTotalPages,
  PageCursorAnchor,
  planFirestorePageLoad,
  sliceAuditPage,
} from './auditPagination';

test('AUDIT_PAGE_SIZE defaults to 30 rows per page', () => {
  assert.equal(AUDIT_PAGE_SIZE, 30);
});

test('computeTotalPages and clampPageNumber handle empty, exact multiples, and thousands of rows', () => {
  assert.equal(computeTotalPages(0), 1);
  assert.equal(computeTotalPages(1), 1);
  assert.equal(computeTotalPages(30), 1);
  assert.equal(computeTotalPages(31), 2);
  assert.equal(computeTotalPages(2450), 82);

  assert.equal(clampPageNumber(0, 82), 1);
  assert.equal(clampPageNumber(-3, 82), 1);
  assert.equal(clampPageNumber(99, 82), 82);
  assert.equal(clampPageNumber(7, 82), 7);
});

test('computePageRange and sliceAuditPage return exact 30-item slices and display bounds', () => {
  const rows = Array.from({ length: 75 }, (_, i) => `log-${i + 1}`);

  const p1 = computePageRange(1, rows.length);
  assert.deepEqual(p1, {
    page: 1,
    totalPages: 3,
    startIndex: 0,
    endIndex: 30,
    startDisplay: 1,
    endDisplay: 30,
  });
  assert.equal(sliceAuditPage(rows, 1).length, 30);
  assert.equal(sliceAuditPage(rows, 1)[0], 'log-1');
  assert.equal(sliceAuditPage(rows, 1)[29], 'log-30');

  const p2 = computePageRange(2, rows.length);
  assert.deepEqual(p2, {
    page: 2,
    totalPages: 3,
    startIndex: 30,
    endIndex: 60,
    startDisplay: 31,
    endDisplay: 60,
  });
  assert.equal(sliceAuditPage(rows, 2)[0], 'log-31');

  const p3 = computePageRange(3, rows.length);
  assert.deepEqual(p3, {
    page: 3,
    totalPages: 3,
    startIndex: 60,
    endIndex: 75,
    startDisplay: 61,
    endDisplay: 75,
  });
  assert.equal(sliceAuditPage(rows, 3).length, 15);
  assert.equal(sliceAuditPage(rows, 3)[14], 'log-75');

  const emptyRange = computePageRange(2, 0);
  assert.deepEqual(emptyRange, {
    page: 1,
    totalPages: 1,
    startIndex: 0,
    endIndex: 0,
    startDisplay: 0,
    endDisplay: 0,
  });
});

test('buildVisiblePageTokens produces compact windowed page buttons with ellipses', () => {
  assert.deepEqual(buildVisiblePageTokens(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(buildVisiblePageTokens(1, 25), [1, 2, 3, 4, 'ellipsis-right', 25]);
  assert.deepEqual(buildVisiblePageTokens(12, 25), [1, 'ellipsis-left', 11, 12, 13, 'ellipsis-right', 25]);
  assert.deepEqual(buildVisiblePageTokens(25, 25), [1, 'ellipsis-left', 22, 23, 24, 25]);
});

test('planFirestorePageLoad picks single-page queries when possible and minimal hops otherwise', () => {
  const anchors = new Map<number, PageCursorAnchor<string>>();

  // Page 1 always fetches FIRST_PAGE directly
  assert.deepEqual(planFirestorePageLoad(1, 2450, anchors), { strategy: 'FIRST_PAGE' });

  // Last page (82 of 2450 -> 20 items) jumps directly using LAST_PAGE without scanning pages 1..81
  assert.deepEqual(planFirestorePageLoad(82, 2450, anchors), {
    strategy: 'LAST_PAGE',
    lastPageCount: 20,
  });

  // Exact multiple last page (2400 -> 30 items on page 80)
  assert.deepEqual(planFirestorePageLoad(80, 2400, anchors), {
    strategy: 'LAST_PAGE',
    lastPageCount: 30,
  });

  // Adjacent next page with cached endCursor -> single AFTER_CURSOR query
  anchors.set(1, { startCursor: 's1', endCursor: 'e1' });
  assert.deepEqual(planFirestorePageLoad(2, 2450, anchors), {
    strategy: 'AFTER_CURSOR',
    anchorPage: 1,
  });

  // Adjacent prev page with cached startCursor -> single BEFORE_CURSOR query
  anchors.set(82, { startCursor: 's82', endCursor: 'e82' });
  assert.deepEqual(planFirestorePageLoad(81, 2450, anchors), {
    strategy: 'BEFORE_CURSOR',
    anchorPage: 82,
  });

  // Jumping to page 79 (close to end, page 82 cached) steps backward from page 82 (3 hops vs 78 hops!)
  assert.deepEqual(planFirestorePageLoad(79, 2450, anchors), {
    strategy: 'STEP_BACKWARD',
    fromPage: 82,
    steps: 3,
  });

  // Jumping to page 4 (close to page 1) steps forward from cached page 1 (3 hops)
  assert.deepEqual(planFirestorePageLoad(4, 2450, anchors), {
    strategy: 'STEP_FORWARD',
    fromPage: 1,
    steps: 3,
  });
});
