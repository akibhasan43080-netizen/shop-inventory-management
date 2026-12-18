import * as ZXingNS from '@zxing/library';
import type { MultiFormatReader as MultiFormatReaderType } from '@zxing/library';
import { selectBestRearCamera } from './cameraScanner';

const ZXing = ((ZXingNS as unknown as { default?: typeof ZXingNS }).default ?? ZXingNS) as typeof ZXingNS;
const {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} = ZXing;

interface NativeBarcodeBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface NativeBarcodeResult {
  rawValue?: string;
  format?: string;
  boundingBox?: NativeBarcodeBoundingBox;
}

interface NativeBarcodeDetector {
  detect(image: ImageBitmapSource): Promise<NativeBarcodeResult[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

/**
 * Pure grayscale conversion (green-weighted fast integer formula) from RGBA canvas pixels.
 * RGBLuminanceSource in @zxing/library expects 1-byte-per-pixel luminance values when passed a Uint8ClampedArray.
 */
export function rgbaToGrayscaleLuminance(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const pixelCount = width * height;
  const luminance = new Uint8ClampedArray(pixelCount);
  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    luminance[i] = (rgba[p] + (rgba[p + 1] << 1) + rgba[p + 2]) >> 2;
  }
  return luminance;
}

/**
 * Creates a dedicated ZXing MultiFormatReader locked strictly to CODE_128 with TRY_HARDER enabled.
 * Unlike html5-qrcode (which hardcoded TRY_HARDER: false and downscaled frames to ~330px CSS width),
 * TRY_HARDER scans dense horizontal lines in both directions at full native resolution.
 */
export function createCode128Reader(): MultiFormatReaderType {
  const hints = new Map<ZXingNS.DecodeHintType, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new MultiFormatReader();
  reader.setHints(hints);
  return reader;
}

/**
 * Pure Code-128 decoder operating on a 1-byte grayscale pixel buffer.
 * Tries HybridBinarizer first (handles uneven lighting/shadows), then GlobalHistogramBinarizer
 * (often sharper on high-contrast black-on-white thermal stickers).
 */
export function decodeCode128FromGrayscale(
  luminances: Uint8ClampedArray,
  width: number,
  height: number,
  reader: MultiFormatReaderType = createCode128Reader()
): string | null {
  if (!luminances || width < 32 || height < 8 || luminances.length < width * height) {
    return null;
  }
  const source = new RGBLuminanceSource(luminances, width, height);

  // Pass 1: GlobalHistogramBinarizer (very fast & sharp for 1D black-on-white thermal labels)
  try {
    const res = reader.decodeWithState(new BinaryBitmap(new GlobalHistogramBinarizer(source)));
    const text = res?.getText?.();
    if (text) return text;
  } catch {
    // No match in GlobalHistogram pass
  }

  // Pass 2: HybridBinarizer (resilient to shop spotlight glare or uneven shadows)
  try {
    const res = reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(source)));
    const text = res?.getText?.();
    if (text) return text;
  } catch {
    // No match in Hybrid pass
  }

  return null;
}

/**
 * Convenience wrapper decoding Code-128 directly from an RGBA ImageData buffer.
 */
export function decodeCode128FromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  reader: MultiFormatReaderType = createCode128Reader()
): string | null {
  if (!rgba || rgba.length < width * height * 4) return null;
  const lum = rgbaToGrayscaleLuminance(rgba, width, height);
  return decodeCode128FromGrayscale(lum, width, height, reader);
}

/**
 * Computes a high-resolution native crop rectangle from the live camera video stream.
 * Never downscales to CSS viewfinder width (~330px); preserves up to 1280px native width
 * across the central horizontal barcode band so thin 1D Code-128 bars stay razor-sharp.
 */
export function computeNativeDecodeCrop(
  videoWidth: number,
  videoHeight: number,
  wideBand = false
): { sx: number; sy: number; sw: number; sh: number; dw: number; dh: number } {
  const vw = Math.max(64, Math.floor(videoWidth || 640));
  const vh = Math.max(48, Math.floor(videoHeight || 480));

  // Keep central horizontal width (94%) aligned with the visible viewfinder box
  const sx = Math.floor(vw * 0.03);
  const sw = Math.max(64, vw - sx * 2);

  // Stay focused on the center targeting band (42%-54% height) so neighboring rows on a sticker sheet aren't accidentally scanned
  const heightFraction = wideBand ? 0.54 : 0.42;
  const sh = Math.max(48, Math.floor(vh * heightFraction));
  const sy = Math.max(0, Math.floor((vh - sh) / 2));

  // Preserve full sharpness up to 1280px wide (4x sharper than html5-qrcode's 330px CSS canvas!)
  const maxDecodeWidth = 1280;
  const scale = sw > maxDecodeWidth ? maxDecodeWidth / sw : 1;
  const dw = Math.max(64, Math.round(sw * scale));
  const dh = Math.max(32, Math.round(sh * scale));

  return { sx, sy, sw, sh, dw, dh };
}

/**
 * Selects the single barcode hit closest to the center viewfinder crosshair from native BarcodeDetector results.
 * Filters out neighboring tags lying outside the central targeting box so scanning one tag on a sheet
 * or garment rack never grabs adjacent products at the same time.
 */
export function selectCenteredBarcodeHit(
  hits: NativeBarcodeResult[],
  videoWidth: number,
  videoHeight: number
): string | null {
  if (!Array.isArray(hits) || hits.length === 0) return null;
  const nonEmpty = hits.filter(
    h => typeof h?.rawValue === 'string' && h.rawValue.trim().length > 0
  );
  if (nonEmpty.length === 0) return null;

  const vw = Math.max(1, videoWidth || 0);
  const vh = Math.max(1, videoHeight || 0);
  const hasBoxes =
    vw > 1 &&
    vh > 1 &&
    nonEmpty.some(
      h =>
        h.boundingBox &&
        Number.isFinite(h.boundingBox.x) &&
        Number.isFinite(h.boundingBox.y) &&
        h.boundingBox.width > 0 &&
        h.boundingBox.height > 0
    );

  if (!hasBoxes) {
    return nonEmpty[0].rawValue!.trim();
  }

  // Matches the visible center viewfinder box with a small aiming tolerance
  const minX = vw * 0.04;
  const maxX = vw * 0.96;
  const minY = vh * 0.22;
  const maxY = vh * 0.78;
  const centerX = vw / 2;
  const centerY = vh / 2;

  let bestValue: string | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (const hit of nonEmpty) {
    const box = hit.boundingBox;
    if (!box || box.width <= 0 || box.height <= 0) continue;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    if (cx < minX || cx > maxX || cy < minY || cy > maxY) {
      continue;
    }
    const dx = cx - centerX;
    const dy = cy - centerY;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestValue = hit.rawValue!.trim();
    }
  }

  return bestValue;
}

export interface CameraEngineStartResult {
  torchSupported: boolean;
  zoomRange: { min: number; max: number; step: number } | null;
  engineMode: 'NATIVE_BARCODE_DETECTOR' | 'ZXING_FULL_HD';
}

export interface CameraBarcodeEngineOptions {
  videoElement: HTMLVideoElement;
  onDecoded: (rawText: string) => void;
  shouldIgnoreFrames?: () => boolean;
}

/**
 * Checks whether the browser provides a working native hardware BarcodeDetector supporting Code-128
 * (built into Android Chrome via Google ML Kit and macOS/Chrome Vision).
 */
async function createNativeCode128Detector(): Promise<NativeBarcodeDetector | null> {
  if (typeof window === 'undefined' || !('BarcodeDetector' in window)) {
    return null;
  }
  const Ctor = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor })
    .BarcodeDetector;
  if (!Ctor) return null;

  try {
    if (typeof Ctor.getSupportedFormats === 'function') {
      const supported = await Ctor.getSupportedFormats();
      if (!Array.isArray(supported) || !supported.includes('code_128')) {
        return null;
      }
    }
    return new Ctor({ formats: ['code_128'] });
  } catch {
    return null;
  }
}

/**
 * Self-contained, zero-transition-lockup rear camera Code-128 scanner engine.
 * - Directly owns getUserMedia + <video> lifecycle (eliminates html5-qrcode's state-machine crashes).
 * - Uses full-resolution native hardware BarcodeDetector on Android/Chrome directly on <video>.
 * - Falls back seamlessly to full-HD cropped @zxing/library Code128Reader (TRY_HARDER: true) on iOS/Firefox/Desktop,
 *   and also runs ZXing periodically alongside native detection as an extra safety net.
 */
export class CameraBarcodeEngine {
  private stream: MediaStream | null = null;
  private videoTrack: MediaStreamTrack | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private canvasEl: HTMLCanvasElement | null = null;
  private canvasCtx: CanvasRenderingContext2D | null = null;
  private nativeDetector: NativeBarcodeDetector | null = null;
  private zxingReader: MultiFormatReaderType | null = null;
  private rafId: number | null = null;
  private running = false;
  private decodeInFlight = false;
  private frameCounter = 0;
  private lastTickAt = 0;

  public isRunning(): boolean {
    return this.running;
  }

  public async start(options: CameraBarcodeEngineOptions): Promise<CameraEngineStartResult> {
    this.stop();

    const { videoElement, onDecoded, shouldIgnoreFrames } = options;
    this.videoEl = videoElement;

    const constraintAttempts: MediaStreamConstraints[] = [
      {
        audio: false,
        video: {
          facingMode: { exact: 'environment' },
          width: { ideal: 1920, min: 640 },
          height: { ideal: 1080, min: 480 },
        },
      },
      {
        audio: false,
        video: {
          facingMode: { exact: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      },
      {
        audio: false,
        video: {
          facingMode: { exact: 'environment' },
        },
      },
      {
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      },
      {
        audio: false,
        video: {
          facingMode: 'environment',
        },
      },
      {
        audio: false,
        video: true,
      },
    ];

    let acquiredStream: MediaStream | null = null;
    let lastError: unknown = null;

    for (const constraints of constraintAttempts) {
      try {
        acquiredStream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (err) {
        lastError = err;
        const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
        if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotReadableError') {
          break;
        }
      }
    }

    // Device enumeration fallback if constraint-based lookup did not succeed
    if (!acquiredStream && typeof navigator.mediaDevices.enumerateDevices === 'function') {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices
          .filter(d => d.kind === 'videoinput' && d.deviceId)
          .map(d => ({ id: d.deviceId, label: d.label || '' }));
        const bestRear = selectBestRearCamera(videoInputs);
        if (bestRear) {
          acquiredStream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { deviceId: { exact: bestRear.id }, width: { ideal: 1280 }, height: { ideal: 720 } },
          });
        }
      } catch (err) {
        lastError = err;
      }
    }

    if (!acquiredStream) {
      throw lastError || new Error('Unable to access camera stream.');
    }

    this.stream = acquiredStream;
    this.videoTrack = acquiredStream.getVideoTracks()[0] ?? null;

    // Enforce iOS Safari & Android Chrome inline muted autoplay
    videoElement.setAttribute('playsinline', 'true');
    videoElement.setAttribute('webkit-playsinline', 'true');
    videoElement.setAttribute('autoplay', 'true');
    videoElement.muted = true;
    videoElement.srcObject = acquiredStream;

    try {
      await videoElement.play();
    } catch {
      // Wait for loadedmetadata and retry play once (iOS Safari edge case)
      await new Promise<void>(resolve => {
        const done = () => {
          videoElement.removeEventListener('loadedmetadata', done);
          resolve();
        };
        videoElement.addEventListener('loadedmetadata', done, { once: true });
        window.setTimeout(done, 800);
      });
      try {
        await videoElement.play();
      } catch {
        // Video element may still render frames once metadata settles
      }
    }

    // Gently enable continuous autofocus & detect Torch / Zoom capabilities
    let torchSupported = false;
    let zoomRange: { min: number; max: number; step: number } | null = null;

    if (this.videoTrack) {
      try {
        const caps =
          typeof this.videoTrack.getCapabilities === 'function'
            ? (this.videoTrack.getCapabilities() as MediaTrackCapabilities & {
                torch?: boolean;
                focusMode?: string[];
                zoom?: { min?: number; max?: number; step?: number };
              })
            : null;

        if (caps?.torch) {
          torchSupported = true;
        }
        if (
          caps?.zoom &&
          typeof caps.zoom.min === 'number' &&
          typeof caps.zoom.max === 'number' &&
          caps.zoom.max > caps.zoom.min
        ) {
          zoomRange = {
            min: caps.zoom.min,
            max: caps.zoom.max,
            step: typeof caps.zoom.step === 'number' && caps.zoom.step > 0 ? caps.zoom.step : 0.1,
          };
        }

        const focusModes = caps?.focusMode;
        if (!focusModes || focusModes.includes('continuous')) {
          await this.videoTrack
            .applyConstraints({
              advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
            })
            .catch(() => {});
        }
      } catch {
        // Devices without getCapabilities / focusMode safely ignore this
      }
    }

    // Initialize both native hardware BarcodeDetector (if available) and ZXing TRY_HARDER reader
    this.nativeDetector = await createNativeCode128Detector();
    this.zxingReader = createCode128Reader();

    this.canvasEl = document.createElement('canvas');
    this.canvasCtx = this.canvasEl.getContext('2d', { willReadFrequently: true });
    this.running = true;
    this.decodeInFlight = false;
    this.frameCounter = 0;
    this.lastTickAt = 0;

    const minFrameIntervalMs = this.nativeDetector ? 65 : 80; // ~12-15 FPS smooth mobile decoding

    const scanLoop = (now: number) => {
      if (!this.running) return;
      this.rafId = window.requestAnimationFrame(scanLoop);

      if (this.decodeInFlight || now - this.lastTickAt < minFrameIntervalMs) {
        return;
      }
      if (shouldIgnoreFrames?.()) {
        return;
      }
      const video = this.videoEl;
      if (!video || video.readyState < 2 || video.videoWidth < 64 || video.videoHeight < 48) {
        return;
      }

      this.lastTickAt = now;
      this.frameCounter += 1;
      this.decodeInFlight = true;

      void this.decodeCurrentFrame(video, onDecoded).finally(() => {
        this.decodeInFlight = false;
      });
    };

    this.rafId = window.requestAnimationFrame(scanLoop);

    return {
      torchSupported,
      zoomRange,
      engineMode: this.nativeDetector ? 'NATIVE_BARCODE_DETECTOR' : 'ZXING_FULL_HD',
    };
  }

  private async decodeCurrentFrame(
    video: HTMLVideoElement,
    onDecoded: (rawText: string) => void
  ): Promise<void> {
    if (!this.running) return;

    // 1. Primary: Native hardware BarcodeDetector directly on FULL-RESOLUTION <video> stream (zero downscale!)
    if (this.nativeDetector) {
      try {
        const hits = await this.nativeDetector.detect(video);
        if (!this.running) return;
        if (Array.isArray(hits) && hits.length > 0) {
          const centeredValue = selectCenteredBarcodeHit(hits, video.videoWidth, video.videoHeight);
          if (centeredValue) {
            onDecoded(centeredValue);
            return;
          }
        }
      } catch {
        // Some Chromium builds reject detect(video) on specific tracks — seamlessly fall through to ZXing!
      }
    }

    // 2. Full-HD cropped ZXing Code128Reader (TRY_HARDER: true).
    // When native detector is active, run ZXing on every 3rd frame as a dual-engine backup;
    // when native detector is absent (iPhone Safari / Firefox), run ZXing on every frame.
    if (this.nativeDetector && this.frameCounter % 3 !== 0) {
      return;
    }

    const ctx = this.canvasCtx;
    const canvas = this.canvasEl;
    const reader = this.zxingReader;
    if (!ctx || !canvas || !reader) return;

    try {
      const useWideBand = this.frameCounter % 2 === 0;
      const crop = computeNativeDecodeCrop(video.videoWidth, video.videoHeight, useWideBand);
      if (canvas.width !== crop.dw || canvas.height !== crop.dh) {
        canvas.width = crop.dw;
        canvas.height = crop.dh;
      }
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.dw, crop.dh);

      const imgData = ctx.getImageData(0, 0, crop.dw, crop.dh);
      const decoded = decodeCode128FromRgba(imgData.data, crop.dw, crop.dh, reader);
      if (decoded && this.running) {
        onDecoded(decoded);
      }
    } catch {
      // Ignore transient frame read errors while video stream settles
    }
  }

  public async setTorch(enabled: boolean): Promise<boolean> {
    if (!this.videoTrack || !this.running) return false;
    try {
      await this.videoTrack.applyConstraints({
        advanced: [{ torch: enabled } as MediaTrackConstraintSet],
      });
      return true;
    } catch {
      return false;
    }
  }

  public async setZoom(level: number): Promise<boolean> {
    if (!this.videoTrack || !this.running) return false;
    try {
      await this.videoTrack.applyConstraints({
        advanced: [{ zoom: level } as MediaTrackConstraintSet],
      });
      return true;
    } catch {
      return false;
    }
  }

  public stop(): void {
    this.running = false;
    this.decodeInFlight = false;

    if (this.rafId !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    if (this.stream) {
      try {
        this.stream.getTracks().forEach(track => {
          try {
            track.stop();
          } catch {
            // ignore
          }
        });
      } catch {
        // ignore
      }
      this.stream = null;
    }

    this.videoTrack = null;

    if (this.videoEl) {
      try {
        this.videoEl.pause();
        this.videoEl.srcObject = null;
      } catch {
        // ignore
      }
      this.videoEl = null;
    }

    this.canvasCtx = null;
    this.canvasEl = null;
    this.nativeDetector = null;
    this.zxingReader = null;
  }
}
