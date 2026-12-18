import test from 'node:test';
import assert from 'node:assert/strict';
import JsBarcode from 'jsbarcode';
import {
  computeNativeDecodeCrop,
  createCode128Reader,
  decodeCode128FromGrayscale,
  decodeCode128FromRgba,
  rgbaToGrayscaleLuminance,
  selectCenteredBarcodeHit,
} from './cameraBarcodeEngine';
import { computeCode128RenderConfig } from './tagLayout';
import { computeVariantShortBarcode } from './sku';
import { isSampleBarcode, SAMPLE_SHORT_BARCODE } from './pieceUid';

interface JsBarcodeEncodingData {
  encodings?: Array<{ data: string; text?: string }>;
}

/**
 * Generates the exact Code-128 / Code-128C binary bar/space bitstring using JsBarcode and our app's
 * computeCode128RenderConfig, then rasterizes it into an RGBA image buffer with optional
 * realistic camera blur & lighting gradient to test real-world phone decode resilience.
 */
function renderBarcodeToRgba(
  code: string,
  options: {
    scalePxPerModule?: number;
    simulatePhoneLightingAndBlur?: boolean;
  } = {}
): { rgba: Uint8ClampedArray; width: number; height: number; bitLength: number } {
  const cfg = computeCode128RenderConfig({
    code,
    format: 'COMPACT_STICKER',
    isStacked: false,
    isSample: false,
  });

  const holder: JsBarcodeEncodingData = {};
  JsBarcode(holder as unknown as string, code, {
    format: cfg.barcodeFormat,
    width: cfg.width,
    height: cfg.height,
    margin: cfg.margin,
    displayValue: false,
  });

  const bits = holder.encodings?.[0]?.data;
  assert.ok(bits && bits.length > 30, `JsBarcode should generate Code-128 bitstream for ${code}`);

  const scale = options.scalePxPerModule ?? 3;
  const quietModules = Math.max(10, Math.round(cfg.margin));
  const width = (bits.length + quietModules * 2) * scale;
  const topBottomPad = 14;
  const barHeight = Math.max(36, cfg.height * 2);
  const height = barHeight + topBottomPad * 2;

  // Build 1-row luminance profile first
  const row = new Float32Array(width);
  row.fill(245); // clean sticker white paper
  for (let i = 0; i < bits.length; i++) {
    const isBlack = bits[i] === '1';
    const xStart = (quietModules + i) * scale;
    for (let dx = 0; dx < scale; dx++) {
      row[xStart + dx] = isBlack ? 18 : 245;
    }
  }

  // Optional 3-tap camera lens blur + uneven indoor shop lighting gradient
  const blurredRow = new Float32Array(width);
  if (options.simulatePhoneLightingAndBlur) {
    for (let x = 0; x < width; x++) {
      const left = row[Math.max(0, x - 1)];
      const center = row[x];
      const right = row[Math.min(width - 1, x + 1)];
      const blurred = left * 0.22 + center * 0.56 + right * 0.22;
      // Subtle lighting shadow across the sticker (100% left -> 72% right)
      const lightFactor = 1 - 0.28 * (x / width);
      blurredRow[x] = Math.max(0, Math.min(255, Math.round(blurred * lightFactor)));
    }
  } else {
    blurredRow.set(row);
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const insideBars = y >= topBottomPad && y < height - topBottomPad;
    for (let x = 0; x < width; x++) {
      const lum = insideBars ? blurredRow[x] : options.simulatePhoneLightingAndBlur ? 210 : 250;
      const p = (y * width + x) * 4;
      rgba[p] = lum;
      rgba[p + 1] = lum;
      rgba[p + 2] = lum;
      rgba[p + 3] = 255;
    }
  }

  return { rgba, width, height, bitLength: bits.length };
}

test('computeVariantShortBarcode generates deterministic 8-digit Code-128C codes (79 modules) that decode reliably', () => {
  const reader = createCode128Reader();
  const skus = ['ARSH-PNJ-M-BLK', 'ARSH-SLK-XXL-EMR', 'THN-COT-RED-44', 'ARSHOD-KRT-NAVY-L'];
  const generated = new Set<string>();

  for (const sku of skus) {
    const shortCode = computeVariantShortBarcode(sku);
    assert.match(shortCode, /^[1-9]\d{7}$/, `Expected 8-digit numeric code for ${sku}`);
    assert.equal(computeVariantShortBarcode(sku.toLowerCase()), shortCode, 'Must be deterministic');
    assert.equal(isSampleBarcode(shortCode), false);
    generated.add(shortCode);

    // Real JsBarcode Code-128C encoding must be ultra-compact 79 modules (vs 123+ for UIDs, 211+ for SKUs)
    const rendered = renderBarcodeToRgba(shortCode, {
      scalePxPerModule: 2,
      simulatePhoneLightingAndBlur: true,
    });
    assert.equal(rendered.bitLength, 79, '8-digit Code-128C must encode into exactly 79 modules');
    assert.equal(
      decodeCode128FromRgba(rendered.rgba, rendered.width, rendered.height, reader),
      shortCode,
      `Must decode compact 8-digit Code-128C barcode for ${sku}`
    );
  }

  assert.equal(generated.size, skus.length, 'Distinct SKUs must map to distinct 8-digit codes');
  assert.equal(isSampleBarcode(SAMPLE_SHORT_BARCODE), true);
});

test('cameraBarcodeEngine decodes real JsBarcode Code-128 legacy UIDs and SKUs cleanly from RGBA frames', () => {
  const reader = createCode128Reader();
  const sampleCodes = ['U-9012AB', 'U-7K2M9X', 'ARSH-PNJ-M-BLK', 'THN-BOR-RED-44'];

  for (const code of sampleCodes) {
    const clean = renderBarcodeToRgba(code, { scalePxPerModule: 2, simulatePhoneLightingAndBlur: false });
    const decodedClean = decodeCode128FromRgba(clean.rgba, clean.width, clean.height, reader);
    assert.equal(decodedClean, code, `Should decode crisp sticker barcode ${code}`);

    const phoneCameraFrame = renderBarcodeToRgba(code, {
      scalePxPerModule: 3,
      simulatePhoneLightingAndBlur: true,
    });
    const decodedPhone = decodeCode128FromRgba(
      phoneCameraFrame.rgba,
      phoneCameraFrame.width,
      phoneCameraFrame.height,
      reader
    );
    assert.equal(decodedPhone, code, `Should decode blurred/shaded camera frame for ${code}`);
  }
});

test('rgbaToGrayscaleLuminance produces exact 1-byte-per-pixel luminance and decodes via decodeCode128FromGrayscale', () => {
  const { rgba, width, height } = renderBarcodeToRgba('48291036', { scalePxPerModule: 2 });
  const lum = rgbaToGrayscaleLuminance(rgba, width, height);
  assert.equal(lum.length, width * height);
  assert.equal(decodeCode128FromGrayscale(lum, width, height), '48291036');

  // Blank white frame should cleanly return null without throwing
  const blank = new Uint8ClampedArray(320 * 100).fill(255);
  assert.equal(decodeCode128FromGrayscale(blank, 320, 100), null);
});

test('computeNativeDecodeCrop preserves up to 1280px native width and stays strictly inside video bounds', () => {
  const fullHdFocused = computeNativeDecodeCrop(1920, 1080, false);
  assert.equal(fullHdFocused.dw, 1280);
  assert.ok(fullHdFocused.sx >= 0 && fullHdFocused.sx + fullHdFocused.sw <= 1920);
  assert.ok(fullHdFocused.sy >= 0 && fullHdFocused.sy + fullHdFocused.sh <= 1080);

  const hd720Wide = computeNativeDecodeCrop(1280, 720, true);
  assert.ok(hd720Wide.dw >= 1200, 'Should NOT downscale 720p stream to tiny CSS width');
  assert.ok(hd720Wide.sh > computeNativeDecodeCrop(1280, 720, false).sh);
  assert.ok(hd720Wide.sx + hd720Wide.sw <= 1280);
  assert.ok(hd720Wide.sy + hd720Wide.sh <= 720);
});

test('selectCenteredBarcodeHit ignores neighboring tags outside the center viewfinder and picks closest-to-center hit', () => {
  // Only top/bottom edge tags visible (outside center 22%-78% vertical box) -> ignored
  assert.equal(
    selectCenteredBarcodeHit(
      [
        { rawValue: '11111111', boundingBox: { x: 500, y: 40, width: 220, height: 60 } },
        { rawValue: '22222222', boundingBox: { x: 500, y: 920, width: 220, height: 60 } },
      ],
      1920,
      1080
    ),
    null
  );

  // Two tags inside targeting box -> selects the one closest to exact center (960, 540)
  assert.equal(
    selectCenteredBarcodeHit(
      [
        { rawValue: '33333333', boundingBox: { x: 180, y: 450, width: 220, height: 80 } },
        { rawValue: '44444444', boundingBox: { x: 850, y: 500, width: 220, height: 80 } },
      ],
      1920,
      1080
    ),
    '44444444'
  );
});
