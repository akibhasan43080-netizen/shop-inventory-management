import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeScannedBarcode,
  shouldAcceptContinuousScan,
  shouldConfirmUnknownCameraCode,
  processHidKeystroke,
  isValidNoSuffixBarcodeBurst,
} from './scannerInput';
import { buildBarcodeSvgCacheKey } from './barcodeSvgCache';

test('normalizeScannedBarcode strips control chars, zero-width chars, AIM prefix, and Bangla digits', () => {
  assert.equal(normalizeScannedBarcode(' \x02arshod-১২৩৪\r\n '), 'ARSHOD-1234');
  assert.equal(normalizeScannedBarcode('\uFEFF\u200Bu-8842ab\u200C'), 'U-8842AB');
  assert.equal(normalizeScannedBarcode(']C1PC-884210'), 'PC-884210');
  assert.equal(normalizeScannedBarcode(']E08941100512345'), '8941100512345');
  assert.equal(normalizeScannedBarcode('   '), '');
});

test('shouldAcceptContinuousScan debounces duplicate frames but accepts new barcodes immediately', () => {
  const t0 = 10000;
  // First scan accepted
  assert.equal(
    shouldAcceptContinuousScan({
      code: 'PC-100001',
      nowMs: t0,
      lastCode: null,
      lastTimestampMs: 0,
    }),
    true
  );

  // Same code 400ms later rejected
  assert.equal(
    shouldAcceptContinuousScan({
      code: 'pc-100001',
      nowMs: t0 + 400,
      lastCode: 'PC-100001',
      lastTimestampMs: t0,
    }),
    false
  );

  // Different code 50ms later accepted immediately for continuous paper scanning!
  assert.equal(
    shouldAcceptContinuousScan({
      code: 'PC-100002',
      nowMs: t0 + 50,
      lastCode: 'PC-100001',
      lastTimestampMs: t0,
    }),
    true
  );

  // Same code after cooldown (> 1600ms) accepted again
  assert.equal(
    shouldAcceptContinuousScan({
      code: 'PC-100001',
      nowMs: t0 + 1700,
      lastCode: 'PC-100001',
      lastTimestampMs: t0,
    }),
    true
  );

  // Post-success camera cooldown blocks even a DIFFERENT adjacent tag during the 1100ms window
  assert.equal(
    shouldAcceptContinuousScan({
      code: '71280511',
      nowMs: t0 + 400,
      lastCode: '89221596',
      lastTimestampMs: t0,
      lastSuccessTimestampMs: t0,
      postSuccessCooldownMs: 1100,
    }),
    false
  );
  assert.equal(
    shouldAcceptContinuousScan({
      code: '71280511',
      nowMs: t0 + 1150,
      lastCode: '89221596',
      lastTimestampMs: t0,
      lastSuccessTimestampMs: t0,
      postSuccessCooldownMs: 1100,
    }),
    true
  );
});

test('processHidKeystroke captures fast USB/Bluetooth scanner bursts ending in Enter or Tab', () => {
  const chars = 'PC-778899'.split('');
  let buffer = '';
  let lastTs = 0;
  let now = 5000;

  for (const ch of chars) {
    now += 12; // typical HID wedge speed: ~12ms/char
    const res = processHidKeystroke({
      key: ch,
      nowMs: now,
      buffer,
      lastKeyTimeMs: lastTs,
    });
    assert.equal(res.action, 'BUFFER');
    buffer = res.nextBuffer;
    lastTs = res.nextLastKeyTimeMs;
  }

  // Terminator Enter
  const enterRes = processHidKeystroke({
    key: 'Enter',
    nowMs: now + 15,
    buffer,
    lastKeyTimeMs: lastTs,
  });
  assert.equal(enterRes.action, 'SUBMIT');
  assert.equal(enterRes.code, 'PC-778899');
  assert.equal(enterRes.nextBuffer, '');

  // Also works with Tab terminator
  const tabRes = processHidKeystroke({
    key: 'Tab',
    nowMs: now + 20,
    buffer: 'ARSHOD-REG-NAVY-M',
    lastKeyTimeMs: now,
  });
  assert.equal(tabRes.action, 'SUBMIT');
  assert.equal(tabRes.code, 'ARSHOD-REG-NAVY-M');
});

test('processHidKeystroke resets buffer on slow human typing gaps', () => {
  const step1 = processHidKeystroke({
    key: 'A',
    nowMs: 1000,
    buffer: '',
    lastKeyTimeMs: 0,
  });
  const step2 = processHidKeystroke({
    key: 'B',
    nowMs: 1350, // 350ms gap -> too slow for hardware scanner
    buffer: step1.nextBuffer,
    lastKeyTimeMs: step1.nextLastKeyTimeMs,
  });
  assert.equal(step2.nextBuffer, 'B');
  assert.equal(step2.isRapidBurst, false);

  const enterRes = processHidKeystroke({
    key: 'Enter',
    nowMs: 1400,
    buffer: step2.nextBuffer,
    lastKeyTimeMs: step2.nextLastKeyTimeMs,
  });
  assert.equal(enterRes.action, 'RESET');
});

test('isValidNoSuffixBarcodeBurst recognizes barcode strings without trailing Enter', () => {
  assert.equal(isValidNoSuffixBarcodeBurst('PC-123456'), true);
  assert.equal(isValidNoSuffixBarcodeBurst('ARSHOD-REG-M'), true);
  assert.equal(isValidNoSuffixBarcodeBurst('AB'), false);
  assert.equal(isValidNoSuffixBarcodeBurst('hello world'), false);
});

test('processHidKeystroke tolerates Bluetooth HID keystroke jitter up to 105ms and 400ms Enter delay', () => {
  const chars = 'U-9911AB'.split('');
  let buffer = '';
  let lastTs = 0;
  let now = 8000;

  chars.forEach((ch, idx) => {
    now += idx % 2 === 0 ? 25 : 105; // simulates Bluetooth HID packet batching jitter
    const res = processHidKeystroke({
      key: ch,
      nowMs: now,
      buffer,
      lastKeyTimeMs: lastTs,
    });
    assert.equal(res.action, 'BUFFER');
    buffer = res.nextBuffer;
    lastTs = res.nextLastKeyTimeMs;
  });

  const enterRes = processHidKeystroke({
    key: 'Enter',
    nowMs: now + 380,
    buffer,
    lastKeyTimeMs: lastTs,
  });
  assert.equal(enterRes.action, 'SUBMIT');
  assert.equal(enterRes.code, 'U-9911AB');
});

test('shouldConfirmUnknownCameraCode ignores 1-frame motion-blur misreads and confirms after 2 matching frames', () => {
  const t0 = 20000;
  // 1st blurry unknown frame -> NOT confirmed yet
  const r1 = shouldConfirmUnknownCameraCode({
    code: '41982031',
    nowMs: t0,
    pendingCode: null,
    pendingTimestampMs: 0,
  });
  assert.equal(r1.confirmed, false);
  assert.equal(r1.nextPendingCode, '41982031');

  // Different random noise frame -> still NOT confirmed, updates pending
  const rNoise = shouldConfirmUnknownCameraCode({
    code: '99887766',
    nowMs: t0 + 120,
    pendingCode: r1.nextPendingCode,
    pendingTimestampMs: r1.nextPendingTimestampMs,
  });
  assert.equal(rNoise.confirmed, false);
  assert.equal(rNoise.nextPendingCode, '99887766');

  // 2nd matching frame within window -> confirmed!
  const r2 = shouldConfirmUnknownCameraCode({
    code: '99887766',
    nowMs: t0 + 280,
    pendingCode: rNoise.nextPendingCode,
    pendingTimestampMs: rNoise.nextPendingTimestampMs,
  });
  assert.equal(r2.confirmed, true);
  assert.equal(r2.nextPendingCode, null);

  // Stale matching frame outside 1400ms window -> does NOT confirm
  const rExpired = shouldConfirmUnknownCameraCode({
    code: '41982031',
    nowMs: t0 + 2500,
    pendingCode: '41982031',
    pendingTimestampMs: t0,
  });
  assert.equal(rExpired.confirmed, false);
});

test('buildBarcodeSvgCacheKey deduplicates identical variant tags while distinguishing formats and sample state', () => {
  const k1 = buildBarcodeSvgCacheKey({
    code: '89221596',
    format: 'COMPACT_STICKER',
    isStacked: false,
    isSample: false,
  });
  const k2 = buildBarcodeSvgCacheKey({
    code: ' 89221596 ',
    format: 'COMPACT_STICKER',
    isStacked: false,
    isSample: false,
  });
  const kHangtag = buildBarcodeSvgCacheKey({
    code: '89221596',
    format: 'HANGTAG',
    isStacked: false,
    isSample: false,
  });
  assert.equal(k1, k2);
  assert.notEqual(k1, kHangtag);
});

