/**
 * Incremental cell-level & row-keyed diff engine for Google Sheets Master Sync.
 *
 * Guarantees:
 * - Never rewrites unchanged cells or unchanged rows.
 * - Updates only modified fields in-place using compact A1 cell ranges.
 * - Appends new records cleanly at the bottom without shifting existing rows.
 * - Identifies only deleted record rows for surgical removal.
 */

export type SheetCellValue = string | number | boolean | null | undefined;

export interface SheetValuePatch {
  range: string;
  values: (string | number)[][];
}

export interface KeyedRowEntry {
  key: string;
  row: (string | number)[];
}

export interface KeyedSheetDiffPlan {
  valueUpdates: SheetValuePatch[];
  /** 0-based row indices to delete via deleteDimension, sorted descending (bottom-up). */
  deleteRowIndices0Based: number[];
  /** Exact predicted sheet matrix after applying valueUpdates then deleteRowIndices0Based. */
  nextCachedRows: (string | number)[][];
}

/**
 * Convert 0-based column index to Excel/Google Sheets column letters (0 -> A, 25 -> Z, 26 -> AA).
 */
export function colIndexToLetter(colIndex: number): string {
  let index = colIndex;
  let letters = '';
  while (index >= 0) {
    letters = String.fromCharCode((index % 26) + 65) + letters;
    index = Math.floor(index / 26) - 1;
  }
  return letters;
}

/**
 * Neutralize potential spreadsheet formula injection in untrusted text cells
 * before sending via Google Sheets `valueInputOption: 'USER_ENTERED'`.
 * Leading `=`, `+`, `-`, `@`, `\t`, or `\r` characters (after optional whitespace)
 * are prefixed with a single quote `'` so Sheets treats the cell strictly as literal text.
 */
export function sanitizeSheetTextCell(value: SheetCellValue): string {
  if (value === null || value === undefined) return '';
  const raw = String(value);
  if (/^[\t\r\n ]*[=+\-@]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

/**
 * Normalize values returned by Google Sheets API (often strings or formatted numbers)
 * against JS values so numerically or textually identical cells don't trigger redundant writes.
 */
export function normalizeSheetCell(value: SheetCellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  let str = String(value).trim();
  // Google Sheets strips the escaping leading apostrophe when returning literal text via values.get
  if (str.startsWith("'") && /^[\t\r\n ]*[=+\-@]/.test(str.slice(1))) {
    str = str.slice(1).trim();
  }
  // Normalize numeric strings with thousands commas (e.g. "1,250" -> "1250")
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(str)) {
    return str.replace(/,/g, '');
  }
  return str;
}

export function cellsEqual(a: SheetCellValue, b: SheetCellValue): boolean {
  return normalizeSheetCell(a) === normalizeSheetCell(b);
}

/**
 * Compute minimal contiguous cell patches for a single row (1-based rowNumber).
 */
export function diffSingleRow(
  tabName: string,
  rowNumber1Based: number,
  existingRow: SheetCellValue[] | undefined,
  targetRow: (string | number)[],
  colCount: number
): SheetValuePatch[] {
  const patches: SheetValuePatch[] = [];
  const safeExisting = existingRow ?? [];

  let runStart = -1;
  let runValues: (string | number)[] = [];

  const flushRun = (endColInclusive: number) => {
    if (runStart === -1) return;
    const startCol = colIndexToLetter(runStart);
    const endCol = colIndexToLetter(endColInclusive);
    const range =
      runStart === endColInclusive
        ? `'${tabName}'!${startCol}${rowNumber1Based}`
        : `'${tabName}'!${startCol}${rowNumber1Based}:${endCol}${rowNumber1Based}`;
    patches.push({ range, values: [runValues] });
    runStart = -1;
    runValues = [];
  };

  for (let c = 0; c < colCount; c++) {
    const targetVal = targetRow[c] ?? '';
    const existingVal = safeExisting[c] ?? '';
    if (!cellsEqual(existingVal, targetVal)) {
      if (runStart === -1) {
        runStart = c;
        runValues = [targetVal];
      } else {
        runValues.push(targetVal);
      }
    } else {
      flushRun(c - 1);
    }
  }
  flushRun(colCount - 1);

  return patches;
}

/**
 * Diff a fixed-layout sheet (like Overview & Summary) cell-by-cell.
 * Only modified cells are emitted; unchanged headers, labels, and metrics are never touched.
 */
export function diffFixedMatrix(
  tabName: string,
  existingRows: (string | number)[][],
  targetRows: (string | number)[][],
  colCount: number
): { valueUpdates: SheetValuePatch[]; nextCachedRows: (string | number)[][] } {
  // Brand-new empty tab: write initial layout cleanly in one range
  if (existingRows.length === 0 && targetRows.length > 0) {
    const endCol = colIndexToLetter(colCount - 1);
    return {
      valueUpdates: [
        {
          range: `'${tabName}'!A1:${endCol}${targetRows.length}`,
          values: targetRows,
        },
      ],
      nextCachedRows: targetRows.map(r => [...r]),
    };
  }

  const valueUpdates: SheetValuePatch[] = [];
  const maxRows = Math.max(existingRows.length, targetRows.length);

  for (let r = 0; r < maxRows; r++) {
    const targetRow = targetRows[r] ?? Array(colCount).fill('');
    const existingRow = existingRows[r];
    const rowPatches = diffSingleRow(tabName, r + 1, existingRow, targetRow, colCount);
    valueUpdates.push(...rowPatches);
  }

  return {
    valueUpdates,
    nextCachedRows: targetRows.map(r => [...r]),
  };
}

/**
 * Plan a row-keyed incremental update for tabular sheets (Catalog, Logs, Dues).
 *
 * - Matches each database record by stable key to its existing sheet row.
 * - Existing rows with changes receive ONLY cell-level patches for changed columns.
 * - Unchanged rows produce 0 updates.
 * - New records are appended at the bottom without shifting existing rows.
 * - Records removed from the database are collected in deleteRowIndices0Based (descending).
 */
export function planKeyedSheetDiff(
  tabName: string,
  headers: string[],
  existingRows: (string | number)[][],
  desiredEntries: KeyedRowEntry[],
  getKeyFromExistingRow: (row: (string | number)[]) => string | null
): KeyedSheetDiffPlan {
  const colCount = headers.length;
  const endColLetter = colIndexToLetter(colCount - 1);

  // Brand-new completely empty tab -> single clean initial population
  if (existingRows.length === 0) {
    const allRows: (string | number)[][] = [headers, ...desiredEntries.map(e => e.row)];
    return {
      valueUpdates: [
        {
          range: `'${tabName}'!A1:${endColLetter}${allRows.length}`,
          values: allRows,
        },
      ],
      deleteRowIndices0Based: [],
      nextCachedRows: allRows.map(r => [...r]),
    };
  }

  const valueUpdates: SheetValuePatch[] = [];
  const workingRows: (string | number)[][] = existingRows.map(r => {
    const padded = [...r];
    while (padded.length < colCount) padded.push('');
    return padded;
  });

  // 1. Check header row (row 1 / index 0) — only patch if missing or altered
  const headerPatches = diffSingleRow(tabName, 1, workingRows[0], headers, colCount);
  valueUpdates.push(...headerPatches);
  workingRows[0] = [...headers];

  // 2. Index existing data rows (index >= 1) by stable key
  const existingKeyToRowIdx = new Map<string, number>();
  const duplicateOrOrphanRowIndices: number[] = [];

  for (let r = 1; r < workingRows.length; r++) {
    const row = workingRows[r];
    const isRowCompletelyEmpty = row.every(cell => normalizeSheetCell(cell) === '');
    if (isRowCompletelyEmpty) {
      duplicateOrOrphanRowIndices.push(r);
      continue;
    }

    const key = getKeyFromExistingRow(row);
    if (!key) {
      // Preserve unrecognizable / manually-added rows? No — only track keyed rows; leave non-keyed rows untouched
      // Wait: to avoid accidentally deleting a user's manual note row, only delete rows with a recognized key
      // that no longer exist in the database (or blank spacer rows).
      continue;
    }

    if (existingKeyToRowIdx.has(key)) {
      // Duplicate key already present in sheet -> mark duplicate row for cleanup
      duplicateOrOrphanRowIndices.push(r);
    } else {
      existingKeyToRowIdx.set(key, r);
    }
  }

  // 3. Apply in-place cell patches for existing keys & queue new rows for bottom append
  const seenKeys = new Set<string>();
  const rowsToAppend: (string | number)[][] = [];

  for (const entry of desiredEntries) {
    if (seenKeys.has(entry.key)) continue;
    seenKeys.add(entry.key);

    const existingIdx = existingKeyToRowIdx.get(entry.key);
    if (existingIdx !== undefined) {
      const rowPatches = diffSingleRow(
        tabName,
        existingIdx + 1,
        workingRows[existingIdx],
        entry.row,
        colCount
      );
      valueUpdates.push(...rowPatches);
      workingRows[existingIdx] = [...entry.row];
    } else {
      rowsToAppend.push([...entry.row]);
    }
  }

  // 4. Append brand-new records cleanly at the bottom (never shifting existing rows)
  if (rowsToAppend.length > 0) {
    const startRow1Based = workingRows.length + 1;
    const endRow1Based = workingRows.length + rowsToAppend.length;
    valueUpdates.push({
      range: `'${tabName}'!A${startRow1Based}:${endColLetter}${endRow1Based}`,
      values: rowsToAppend,
    });
    for (const appended of rowsToAppend) {
      workingRows.push([...appended]);
    }
  }

  // 5. Identify deleted database records for surgical row deletion (descending index order)
  const deleteSet = new Set<number>(duplicateOrOrphanRowIndices);
  for (const [key, rowIdx] of existingKeyToRowIdx.entries()) {
    if (!seenKeys.has(key)) {
      deleteSet.add(rowIdx);
    }
  }

  const deleteRowIndices0Based = Array.from(deleteSet).sort((a, b) => b - a);

  // Build predicted post-deletion cache
  const nextCachedRows = [...workingRows];
  for (const idx of deleteRowIndices0Based) {
    nextCachedRows.splice(idx, 1);
  }

  return {
    valueUpdates,
    deleteRowIndices0Based,
    nextCachedRows,
  };
}

export function makeLogCompositeKey(
  createdAtIso: string,
  sku: string,
  type: string,
  changeAmount: string | number
): string | null {
  const iso = normalizeSheetCell(createdAtIso);
  const cleanSku = normalizeSheetCell(sku);
  const cleanType = normalizeSheetCell(type);
  const cleanDelta = normalizeSheetCell(changeAmount).replace(/^\+/, '');
  if (!iso && !cleanSku) return null;
  return `${iso}|${cleanSku}|${cleanType}|${cleanDelta}`;
}

export function makeDueCompositeKey(
  receiptNumber: string,
  customerName: string,
  productName: string,
  dateCreated: string
): string | null {
  const rec = normalizeSheetCell(receiptNumber);
  const cust = normalizeSheetCell(customerName);
  const prod = normalizeSheetCell(productName);
  const created = normalizeSheetCell(dateCreated);
  if (!rec && !cust) return null;
  return `${rec}|${cust}|${prod}|${created}`;
}

export function extractCatalogRowKey(row: (string | number)[]): string | null {
  return normalizeSheetCell(row[0]) || null;
}

export function extractLogRowKey(row: (string | number)[]): string | null {
  const recordId = normalizeSheetCell(row[12]);
  if (recordId) return recordId;
  return makeLogCompositeKey(String(row[11] ?? ''), String(row[2] ?? ''), String(row[1] ?? ''), row[4] ?? '');
}

export function extractDueRowKey(row: (string | number)[]): string | null {
  const recordId = normalizeSheetCell(row[14]);
  if (recordId) return recordId;
  return makeDueCompositeKey(String(row[0] ?? ''), String(row[1] ?? ''), String(row[3] ?? ''), String(row[11] ?? ''));
}

export function extractDrawerRowKey(row: (string | number)[]): string | null {
  const recordId = normalizeSheetCell(row[8]);
  if (recordId) return recordId;
  const iso = normalizeSheetCell(row[7]);
  const cat = normalizeSheetCell(row[2]);
  const amt = normalizeSheetCell(row[3]);
  if (!iso && !cat) return null;
  return `${iso}|${cat}|${amt}`;
}

export function extractCustomerRowKey(row: (string | number)[]): string | null {
  const recordId = normalizeSheetCell(row[10]);
  if (recordId) return recordId;
  const custType = normalizeSheetCell(row[0]);
  const name = normalizeSheetCell(row[1]);
  const phone = normalizeSheetCell(row[2]);
  if (!name && !phone) return null;
  return `${custType}|${name}|${phone}`;
}

