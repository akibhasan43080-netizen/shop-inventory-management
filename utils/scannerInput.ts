import { banglaToEnglishDigits } from './banglaInput';

/**
 * Normalizes raw input from any hardware barcode scanner (USB/Bluetooth/2.4GHz HID),
 * mobile camera decoder, or manual paste:
 * - Converts Bangla digits (০-৯) to ASCII 0-9 (handles Bangla OS keyboard layouts)
 * - Strips ASCII control characters (STX, ETX, CR, LF, GS, etc.)
 * - Strips common AIM symbology ID prefixes (e.g. ]C1, ]E0, ]Q1) when enabled on scanners
 * - Trims and uppercases
 */
export function normalizeScannedBarcode(raw: string | null | undefined): string {
  if (!raw) return '';
  let cleaned = banglaToEnglishDigits(String(raw))
    // Remove ASCII control characters and invisible zero-width formatting chars
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x1F\x7F\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim();

  // Strip AIM symbology identifier prefixes like ]C1, ]E0, ]A0, ]Q1 if scanner outputs them
  cleaned = cleaned.replace(/^\][A-Za-z][0-9A-Za-z]/, '');

  return cleaned.trim().toUpperCase();
}

export interface ContinuousScanCheckInput {
  code: string;
  nowMs: number;
  lastCode: string | null;
  lastTimestampMs: number;
  sameCodeCooldownMs?: number;
  lastSuccessTimestampMs?: number;
  postSuccessCooldownMs?: number;
}

/**
 * Determines whether a continuously decoded camera/scanner frame should be processed.
 * - Identical barcode within `sameCodeCooldownMs` (default 1600ms) is ignored so holding
 *   a paper tag steady doesn't fire 15 sound/state updates per second.
 * - Optional `postSuccessCooldownMs` pauses camera capture briefly right after a successful add
 *   so pointing at a sheet or garment rack never grabs multiple neighboring tags in one frame burst.
 */
export function shouldAcceptContinuousScan({
  code,
  nowMs,
  lastCode,
  lastTimestampMs,
  sameCodeCooldownMs = 1600,
  lastSuccessTimestampMs = 0,
  postSuccessCooldownMs = 0,
}: ContinuousScanCheckInput): boolean {
  const normalized = normalizeScannedBarcode(code);
  if (!normalized) return false;
  if (
    postSuccessCooldownMs > 0 &&
    lastSuccessTimestampMs > 0 &&
    nowMs - lastSuccessTimestampMs >= 0 &&
    nowMs - lastSuccessTimestampMs < postSuccessCooldownMs
  ) {
    return false;
  }
  if (lastCode && normalized === lastCode && nowMs - lastTimestampMs < sameCodeCooldownMs) {
    return false;
  }
  return true;
}

export interface HidKeystrokeInput {
  key: string;
  nowMs: number;
  buffer: string;
  lastKeyTimeMs: number;
  maxInterKeyMs?: number;
  minLength?: number;
}

export interface HidKeystrokeResult {
  action: 'IGNORE' | 'BUFFER' | 'SUBMIT' | 'RESET';
  code?: string;
  nextBuffer: string;
  nextLastKeyTimeMs: number;
  isRapidBurst: boolean;
}

/**
 * Pure state machine for global USB / Bluetooth / 2.4GHz HID keyboard-wedge barcode scanners.
 * Captures high-speed scanner bursts (<115ms between keystrokes, accommodating wireless Bluetooth HID jitter)
 * ending in Enter or Tab, while safely ignoring normal slow human keyboard navigation.
 */
export function processHidKeystroke({
  key,
  nowMs,
  buffer,
  lastKeyTimeMs,
  maxInterKeyMs = 115,
  minLength = 3,
}: HidKeystrokeInput): HidKeystrokeResult {
  if (key === 'Enter' || key === 'Tab') {
    const gapOk = buffer.length > 0 && nowMs - lastKeyTimeMs <= 450;
    const normalized = normalizeScannedBarcode(buffer);
    if (gapOk && normalized.length >= minLength) {
      return {
        action: 'SUBMIT',
        code: normalized,
        nextBuffer: '',
        nextLastKeyTimeMs: 0,
        isRapidBurst: true,
      };
    }
    return {
      action: 'RESET',
      nextBuffer: '',
      nextLastKeyTimeMs: 0,
      isRapidBurst: false,
    };
  }

  // Ignore modifier/navigation keys
  if (key.length !== 1) {
    return {
      action: 'IGNORE',
      nextBuffer: buffer,
      nextLastKeyTimeMs: lastKeyTimeMs,
      isRapidBurst: false,
    };
  }

  const withinBurstWindow = buffer.length > 0 && nowMs - lastKeyTimeMs <= maxInterKeyMs;
  const nextBuffer = withinBurstWindow ? `${buffer}${key}` : key;

  return {
    action: 'BUFFER',
    nextBuffer,
    nextLastKeyTimeMs: nowMs,
    isRapidBurst: withinBurstWindow,
  };
}

/**
 * Validates a rapid HID scanner burst when the scanner is NOT configured to emit an Enter/Tab suffix.
 * Requires >= 6 alphanumeric/dash barcode characters so random stray key taps never trigger lookups.
 */
export function isValidNoSuffixBarcodeBurst(buffer: string): boolean {
  const normalized = normalizeScannedBarcode(buffer);
  if (normalized.length < 6) return false;
  return /^[A-Z0-9_-]{6,64}$/.test(normalized);
}

export interface UnknownCameraConfirmInput {
  code: string;
  nowMs: number;
  pendingCode: string | null;
  pendingTimestampMs: number;
  confirmWindowMs?: number;
}

export interface UnknownCameraConfirmResult {
  confirmed: boolean;
  nextPendingCode: string | null;
  nextPendingTimestampMs: number;
}

/**
 * Prevents 1-frame motion-blur 1D barcode misreads on phone cameras from flashing false
 * "No product found" errors while aiming. Known inventory codes always match on frame 1 (0ms);
 * unknown camera decodes require 2 matching frames within `confirmWindowMs` (default 1400ms).
 */
export function shouldConfirmUnknownCameraCode({
  code,
  nowMs,
  pendingCode,
  pendingTimestampMs,
  confirmWindowMs = 1400,
}: UnknownCameraConfirmInput): UnknownCameraConfirmResult {
  const normalized = normalizeScannedBarcode(code);
  if (!normalized) {
    return { confirmed: false, nextPendingCode: null, nextPendingTimestampMs: 0 };
  }
  if (
    pendingCode &&
    pendingCode === normalized &&
    nowMs - pendingTimestampMs >= 0 &&
    nowMs - pendingTimestampMs <= confirmWindowMs
  ) {
    return { confirmed: true, nextPendingCode: null, nextPendingTimestampMs: 0 };
  }
  return {
    confirmed: false,
    nextPendingCode: normalized,
    nextPendingTimestampMs: nowMs,
  };
}

