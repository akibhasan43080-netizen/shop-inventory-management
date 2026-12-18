export const AUDIT_PAGE_SIZE = 30;

export interface PageCursorAnchor<T = unknown> {
  startCursor: T | null;
  endCursor: T | null;
}

export type FirestorePagePlan =
  | { strategy: 'FIRST_PAGE' }
  | { strategy: 'AFTER_CURSOR'; anchorPage: number }
  | { strategy: 'BEFORE_CURSOR'; anchorPage: number }
  | { strategy: 'LAST_PAGE'; lastPageCount: number }
  | { strategy: 'STEP_FORWARD'; fromPage: number; steps: number }
  | { strategy: 'STEP_BACKWARD'; fromPage: number; steps: number };

export function computeTotalPages(
  totalItems: number,
  pageSize: number = AUDIT_PAGE_SIZE
): number {
  const safeSize = Math.max(1, Math.floor(pageSize));
  const safeTotal = Math.max(0, Math.floor(totalItems));
  return Math.max(1, Math.ceil(safeTotal / safeSize));
}

export function clampPageNumber(page: number, totalPages: number): number {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  if (!Number.isFinite(page)) return 1;
  return Math.min(safeTotal, Math.max(1, Math.floor(page)));
}

export function computePageRange(
  requestedPage: number,
  totalItems: number,
  pageSize: number = AUDIT_PAGE_SIZE
): {
  page: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
  startDisplay: number;
  endDisplay: number;
} {
  const safeSize = Math.max(1, Math.floor(pageSize));
  const safeTotal = Math.max(0, Math.floor(totalItems));
  const totalPages = computeTotalPages(safeTotal, safeSize);
  const page = clampPageNumber(requestedPage, totalPages);

  if (safeTotal === 0) {
    return {
      page: 1,
      totalPages: 1,
      startIndex: 0,
      endIndex: 0,
      startDisplay: 0,
      endDisplay: 0,
    };
  }

  const startIndex = (page - 1) * safeSize;
  const endIndex = Math.min(safeTotal, startIndex + safeSize);

  return {
    page,
    totalPages,
    startIndex,
    endIndex,
    startDisplay: startIndex + 1,
    endDisplay: endIndex,
  };
}

export function sliceAuditPage<T>(
  items: readonly T[],
  requestedPage: number,
  pageSize: number = AUDIT_PAGE_SIZE
): T[] {
  const { startIndex, endIndex } = computePageRange(requestedPage, items.length, pageSize);
  return items.slice(startIndex, endIndex);
}

export type PageToken = number | 'ellipsis-left' | 'ellipsis-right';

export function buildVisiblePageTokens(
  currentPage: number,
  totalPages: number
): PageToken[] {
  const safeTotal = Math.max(1, Math.floor(totalPages));
  const page = clampPageNumber(currentPage, safeTotal);

  if (safeTotal <= 7) {
    return Array.from({ length: safeTotal }, (_, i) => i + 1);
  }

  const tokens: PageToken[] = [1];
  let windowStart = Math.max(2, page - 1);
  let windowEnd = Math.min(safeTotal - 1, page + 1);

  if (page <= 3) {
    windowStart = 2;
    windowEnd = 4;
  } else if (page >= safeTotal - 2) {
    windowStart = safeTotal - 3;
    windowEnd = safeTotal - 1;
  }

  if (windowStart > 2) {
    tokens.push('ellipsis-left');
  }

  for (let p = windowStart; p <= windowEnd; p++) {
    tokens.push(p);
  }

  if (windowEnd < safeTotal - 1) {
    tokens.push('ellipsis-right');
  }

  tokens.push(safeTotal);
  return tokens;
}

/**
 * Plans the minimal-read Firestore query strategy to fetch ONLY the selected page.
 * - Page 1: direct limit(pageSize)
 * - Adjacent next page with cached endCursor: direct startAfter(endCursor) + limit(pageSize)
 * - Adjacent prev page with cached startCursor: direct endBefore(startCursor) + limitToLast(pageSize)
 * - Last page: direct ascending limit(lastPageCount) + reverse
 * - Arbitrary unvisited middle page: steps from the nearest cached directional anchor
 *   (or from Page 1 / Last Page, whichever is fewer hops).
 */
export function planFirestorePageLoad<T>(
  requestedPage: number,
  totalItems: number,
  anchors: ReadonlyMap<number, PageCursorAnchor<T>>,
  pageSize: number = AUDIT_PAGE_SIZE
): FirestorePagePlan {
  const safeSize = Math.max(1, Math.floor(pageSize));
  const safeTotal = Math.max(0, Math.floor(totalItems));
  const totalPages = computeTotalPages(safeTotal, safeSize);
  const targetPage = clampPageNumber(requestedPage, totalPages);

  if (targetPage === 1) {
    return { strategy: 'FIRST_PAGE' };
  }

  const prevAnchor = anchors.get(targetPage - 1);
  if (prevAnchor?.endCursor) {
    return { strategy: 'AFTER_CURSOR', anchorPage: targetPage - 1 };
  }

  const nextAnchor = anchors.get(targetPage + 1);
  if (nextAnchor?.startCursor) {
    return { strategy: 'BEFORE_CURSOR', anchorPage: targetPage + 1 };
  }

  if (targetPage === totalPages && safeTotal > 0) {
    const remainder = safeTotal % safeSize;
    return {
      strategy: 'LAST_PAGE',
      lastPageCount: remainder === 0 ? safeSize : remainder,
    };
  }

  // Find closest forward anchor (fromPage < targetPage) and closest backward anchor (fromPage > targetPage)
  let bestForwardFrom = 0; // 0 means start from FIRST_PAGE (Page 1)
  let bestForwardSteps = targetPage;

  let bestBackwardFrom = totalPages + 1; // totalPages + 1 means start from LAST_PAGE
  let bestBackwardSteps = safeTotal > 0 ? (totalPages - targetPage + 1) : Number.MAX_SAFE_INTEGER;

  anchors.forEach((anchor, anchorPage) => {
    if (anchorPage < targetPage && anchor.endCursor) {
      const steps = targetPage - anchorPage;
      if (steps < bestForwardSteps) {
        bestForwardFrom = anchorPage;
        bestForwardSteps = steps;
      }
    }
    if (anchorPage > targetPage && anchor.startCursor) {
      const steps = anchorPage - targetPage;
      if (steps < bestBackwardSteps) {
        bestBackwardFrom = anchorPage;
        bestBackwardSteps = steps;
      }
    }
  });

  if (bestBackwardSteps < bestForwardSteps && safeTotal > 0) {
    return {
      strategy: 'STEP_BACKWARD',
      fromPage: bestBackwardFrom,
      steps: bestBackwardSteps,
    };
  }

  return {
    strategy: 'STEP_FORWARD',
    fromPage: bestForwardFrom,
    steps: bestForwardSteps,
  };
}
