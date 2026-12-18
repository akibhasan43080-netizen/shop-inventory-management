import { useEffect, useState } from 'react';

export const SEARCH_DEBOUNCE_MS = 450;

/**
 * Delays updating the returned value until `delayMs` (default 450ms) has elapsed
 * since the last change to `value`. Prevents firing Firestore queries per keystroke.
 */
export function useDebounce<T>(value: T, delayMs: number = SEARCH_DEBOUNCE_MS): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const trimmed = typeof value === 'string' ? value.trim() : value;
    if (trimmed === '' && value === '') {
      setDebouncedValue(value);
      return;
    }

    const timer = window.setTimeout(() => {
      setDebouncedValue(value);
    }, Math.max(0, delayMs));

    return () => {
      window.clearTimeout(timer);
    };
  }, [value, delayMs]);

  return debouncedValue;
}
