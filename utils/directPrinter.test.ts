import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeMonochromeRowsToEscPosRaster } from './directPrinter';

test('encodeMonochromeRowsToEscPosRaster packs MSB bits into GS v 0 header + ESC/POS cut footer', () => {
  // 8px wide x 2px tall RGBA image:
  // Row 0: [black, white, black, white, white, white, white, black] -> 10100001 = 0xA1
  // Row 1: all white -> 0x00
  const rgba = new Uint8ClampedArray(8 * 2 * 4);
  rgba.fill(255); // all white opaque

  const setBlack = (x: number, y: number) => {
    const idx = (y * 8 + x) * 4;
    rgba[idx] = 0;
    rgba[idx + 1] = 0;
    rgba[idx + 2] = 0;
    rgba[idx + 3] = 255;
  };
  setBlack(0, 0);
  setBlack(2, 0);
  setBlack(7, 0);

  const bytes = encodeMonochromeRowsToEscPosRaster(rgba, 8, 2);

  // Starts with ESC @ (0x1B 0x40)
  assert.equal(bytes[0], 0x1b);
  assert.equal(bytes[1], 0x40);

  // Followed by GS v 0 m xL xH yL yH (1 byte/row, 2 rows)
  assert.deepEqual(Array.from(bytes.slice(2, 10)), [0x1d, 0x76, 0x30, 0x00, 1, 0, 2, 0]);

  // Bitmap rows
  assert.equal(bytes[10], 0xa1);
  assert.equal(bytes[11], 0x00);

  // Ends with ESC d 4 (feed) + GS V 66 3 (partial cut)
  assert.deepEqual(Array.from(bytes.slice(12)), [0x1b, 0x64, 0x04, 0x1d, 0x56, 0x42, 0x03]);
});

test('encodeMonochromeRowsToEscPosRaster slices tall receipts into <= 255px bands safely', () => {
  const width = 16; // 2 bytes/row
  const height = 260; // should split into 255 + 5 rows
  const rgba = new Uint8ClampedArray(width * height * 4);
  rgba.fill(255);

  const bytes = encodeMonochromeRowsToEscPosRaster(rgba, width, height);

  // Band 1 header at offset 2: xL=2, xH=0, yL=255, yH=0
  assert.deepEqual(Array.from(bytes.slice(2, 10)), [0x1d, 0x76, 0x30, 0x00, 2, 0, 255, 0]);

  // Band 2 starts after 255 * 2 = 510 bitmap bytes (offset 10 + 510 = 520)
  assert.deepEqual(Array.from(bytes.slice(520, 528)), [0x1d, 0x76, 0x30, 0x00, 2, 0, 5, 0]);
});
