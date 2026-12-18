import test from 'node:test';
import assert from 'node:assert/strict';
import {
  colIndexToLetter,
  diffFixedMatrix,
  planKeyedSheetDiff,
  extractDueRowKey,
  extractLogRowKey,
  extractDrawerRowKey,
  extractCustomerRowKey,
} from './sheetsDiff';

test('colIndexToLetter converts 0-based indices to A1 column letters', () => {
  assert.equal(colIndexToLetter(0), 'A');
  assert.equal(colIndexToLetter(13), 'N');
  assert.equal(colIndexToLetter(25), 'Z');
  assert.equal(colIndexToLetter(26), 'AA');
});

test('diffFixedMatrix emits patches ONLY for modified cells', () => {
  const existing = [
    ['TITLE', '', ''],
    ['Updated: 10:00', '', ''],
    ['Metric', 'Value', 'Note'],
    ['Retail Value', '50,000', 'Total'],
    ['Stock Units', '20', 'Pcs'],
  ];
  const target = [
    ['TITLE', '', ''],
    ['Updated: 10:05', '', ''],
    ['Metric', 'Value', 'Note'],
    ['Retail Value', 50000, 'Total'], // Same value (50000 vs "50,000") -> NO patch
    ['Stock Units', 19, 'Pcs'], // Changed from 20 -> 19 -> single cell B5 patch
  ];

  const { valueUpdates } = diffFixedMatrix('Overview', existing, target, 3);

  assert.equal(valueUpdates.length, 2);
  assert.deepEqual(valueUpdates[0], {
    range: `'Overview'!A2`,
    values: [['Updated: 10:05']],
  });
  assert.deepEqual(valueUpdates[1], {
    range: `'Overview'!B5`,
    values: [[19]],
  });
});

test('planKeyedSheetDiff updates only changed cells in place without touching other rows', () => {
  const headers = ['SKU', 'Name', 'Qty', 'Price', 'Total', 'Status'];
  const existing = [
    headers,
    ['ARSHOD-REG-BLK-M', 'Regular Panjabi', '10', '2000', '20000', 'In Stock'],
    ['ARSHOD-JAM-RED-L', 'Jamdani Sharee', '5', '6000', '30000', 'In Stock'],
  ];

  // Sell 1 piece of first SKU; second SKU completely unchanged
  const desired = [
    { key: 'ARSHOD-REG-BLK-M', row: ['ARSHOD-REG-BLK-M', 'Regular Panjabi', 9, 2000, 18000, 'In Stock'] },
    { key: 'ARSHOD-JAM-RED-L', row: ['ARSHOD-JAM-RED-L', 'Jamdani Sharee', 5, 6000, 30000, 'In Stock'] },
  ];

  const plan = planKeyedSheetDiff('Catalog', headers, existing, desired, row => String(row[0] || '') || null);

  assert.equal(plan.deleteRowIndices0Based.length, 0);
  // Only C2 (Qty) and E2 (Total) should be patched!
  assert.deepEqual(plan.valueUpdates, [
    { range: `'Catalog'!C2`, values: [[9]] },
    { range: `'Catalog'!E2`, values: [[18000]] },
  ]);
});

test('planKeyedSheetDiff appends new rows at bottom and deletes removed rows surgically', () => {
  const headers = ['SKU', 'Name', 'Qty'];
  const existing = [
    headers,
    ['SKU-1', 'Item One', 5],
    ['SKU-2', 'Item Two', 3],
  ];

  // Remove SKU-1, keep SKU-2 unchanged, add SKU-3
  const desired = [
    { key: 'SKU-2', row: ['SKU-2', 'Item Two', 3] },
    { key: 'SKU-3', row: ['SKU-3', 'Item Three', 8] },
  ];

  const plan = planKeyedSheetDiff('Catalog', headers, existing, desired, row => String(row[0] || '') || null);

  // SKU-2 was untouched, SKU-3 appended at row 4, SKU-1 (index 1) marked for deletion
  assert.deepEqual(plan.valueUpdates, [
    { range: `'Catalog'!A4:C4`, values: [['SKU-3', 'Item Three', 8]] },
  ]);
  assert.deepEqual(plan.deleteRowIndices0Based, [1]);
  assert.deepEqual(plan.nextCachedRows, [
    headers,
    ['SKU-2', 'Item Two', 3],
    ['SKU-3', 'Item Three', 8],
  ]);
});

test('planKeyedSheetDiff produces zero API writes when nothing changed', () => {
  const headers = ['SKU', 'Qty'];
  const existing = [
    headers,
    ['SKU-1', '12'],
  ];
  const desired = [{ key: 'SKU-1', row: ['SKU-1', 12] }];

  const plan = planKeyedSheetDiff('Catalog', headers, existing, desired, row => String(row[0] || '') || null);
  assert.equal(plan.valueUpdates.length, 0);
  assert.equal(plan.deleteRowIndices0Based.length, 0);
});

test('extractDueRowKey patches customer name, phone, and due payment in-place on exact row without duplicating', () => {
  const dueHeaders = [
    'Receipt', 'Customer', 'Phone', 'Item', 'Qty', 'Bill', 'Discount',
    'Paid', 'Due', 'Method', 'Status', 'Created', 'Updated', 'Notes', 'Record ID',
  ];
  const existing = [
    dueHeaders,
    [
      'REC-1001', 'Walk-in Customer', '—', 'Panjabi M', 1, 2500, 0,
      1000, 1500, 'CASH', 'PARTIAL', '12/8/2026, 10:00:00 AM', '12/8/2026, 10:00:00 AM', 'Initial due', 'due-abc-1',
    ],
  ];

  // Edit customer name & phone AND collect 1500 BDT payment -> updates exact row 2 in place!
  const desired = [
    {
      key: 'due-abc-1',
      row: [
        'REC-1001', 'Rahim Mia', '01712345678', 'Panjabi M', 1, 2500, 0,
        2500, 0, 'CASH', 'PAID', '12/8/2026, 10:00:00 AM', '12/8/2026, 11:30:00 AM', 'Full settled', 'due-abc-1',
      ],
    },
  ];

  const plan = planKeyedSheetDiff('Dues', dueHeaders, existing, desired, extractDueRowKey);

  assert.equal(plan.deleteRowIndices0Based.length, 0);
  assert.equal(plan.nextCachedRows.length, 2); // Still 1 header + 1 data row (never duplicated)
  assert.deepEqual(plan.valueUpdates, [
    { range: `'Dues'!B2:C2`, values: [['Rahim Mia', '01712345678']] },
    { range: `'Dues'!H2:I2`, values: [[2500, 0]] },
    { range: `'Dues'!K2`, values: [['PAID']] },
    { range: `'Dues'!M2:N2`, values: [['12/8/2026, 11:30:00 AM', 'Full settled']] },
  ]);
});

test('extractLogRowKey, extractDrawerRowKey, and extractCustomerRowKey patch in-place by Record ID', () => {
  const logHeaders = ['Time', 'Type', 'SKU', 'Name', 'Delta', 'Before', 'After', 'Retail', 'Wholesale', 'Discount', 'Notes', 'ISO', 'Record ID'];
  const existingLogs = [
    logHeaders,
    ['12/8/2026', 'SALE', 'SKU-1', 'Panjabi', -1, 5, 4, 2000, 1300, 0, 'Receipt #REC-101', '2026-12-08T04:00:00.000Z', 'log-xyz-1'],
  ];
  const desiredLogs = [
    {
      key: 'log-xyz-1',
      row: ['12/8/2026', 'SALE', 'SKU-1', 'Panjabi', -1, 5, 4, 2000, 1300, 0, 'Receipt #REC-101 · Exchanged -> #REC-202', '2026-12-08T04:00:00.000Z', 'log-xyz-1'],
    },
  ];
  const logPlan = planKeyedSheetDiff('Logs', logHeaders, existingLogs, desiredLogs, extractLogRowKey);
  assert.equal(logPlan.deleteRowIndices0Based.length, 0);
  assert.deepEqual(logPlan.valueUpdates, [
    { range: `'Logs'!K2`, values: [['Receipt #REC-101 · Exchanged -> #REC-202']] },
  ]);

  assert.equal(extractDrawerRowKey(['t', 'INCOME', 'Sale', 500, 'a@b.c', 'admin', 'note', 'iso', 'drw-99']), 'drw-99');
  assert.equal(extractCustomerRowKey(['SPECIAL', 'Karim', '01800000000', 'Dhaka', 5000, 4000, 1000, 2, 't', 'VIP', 'sc-77']), 'sc-77');
});

