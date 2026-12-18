export type CameraErrorKind =
  | 'PERMISSION_DENIED'
  | 'INSECURE_CONTEXT'
  | 'NO_CAMERA'
  | 'CAMERA_IN_USE'
  | 'UNKNOWN';

export type CameraDevicePlatform = 'ios' | 'android' | 'desktop';

export interface CameraDeviceInfo {
  id: string;
  label: string;
}

export function detectCameraPlatform(userAgent?: string): CameraDevicePlatform {
  const ua = (
    userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  ).toLowerCase();

  if (/iphone|ipad|ipod/.test(ua) || (ua.includes('macintosh') && ua.includes('mobile'))) {
    return 'ios';
  }
  if (ua.includes('android')) {
    return 'android';
  }
  return 'desktop';
}

export function classifyCameraError(
  err: unknown,
  opts?: { isSecureContext?: boolean; hasMediaDevices?: boolean }
): CameraErrorKind {
  if (opts?.isSecureContext === false || opts?.hasMediaDevices === false) {
    return 'INSECURE_CONTEXT';
  }

  const name =
    err && typeof err === 'object' && 'name' in err
      ? String((err as { name?: unknown }).name || '')
      : '';
  const message =
    err instanceof Error
      ? err.message
      : err && typeof err === 'object' && 'message' in err
        ? String((err as { message?: unknown }).message || '')
        : String(err || '');

  const combined = `${name} ${message}`.toLowerCase();

  if (
    combined.includes('notallowederror') ||
    combined.includes('permissiondeniederror') ||
    combined.includes('permission denied') ||
    combined.includes('permission dismissed') ||
    combined.includes('denied by system') ||
    combined.includes('denied by user') ||
    combined.includes('securityerror')
  ) {
    return 'PERMISSION_DENIED';
  }

  if (
    combined.includes('insecure') ||
    combined.includes('https') ||
    combined.includes('mediadevices is undefined') ||
    combined.includes('getusermedia is not implemented') ||
    combined.includes('camera streaming not supported')
  ) {
    return 'INSECURE_CONTEXT';
  }

  if (
    combined.includes('notreadableerror') ||
    combined.includes('trackstarterror') ||
    combined.includes('could not start video source') ||
    combined.includes('device in use')
  ) {
    return 'CAMERA_IN_USE';
  }

  if (
    combined.includes('notfounderror') ||
    combined.includes('devicesnotfounderror') ||
    combined.includes('overconstrainederror') ||
    combined.includes('requested device not found')
  ) {
    return 'NO_CAMERA';
  }

  return 'UNKNOWN';
}

/**
 * Identifies front/selfie camera labels so mobile barcode scanning never selects or offers them.
 */
export function isFrontCameraLabel(label: string): boolean {
  const lower = (label || '').toLowerCase();
  if (!lower) return false;
  return (
    lower.includes('front') ||
    lower.includes('user') ||
    lower.includes('selfie') ||
    lower.includes('facetime') ||
    lower.includes('truedepth')
  );
}

/**
 * Picks the best rear (environment) camera from enumerated devices, strictly excluding front cameras
 * whenever any non-front camera is available, and preferring the standard main back lens over
 * ultra-wide/macro/telephoto lenses that struggle to focus on close hangtags.
 */
export function selectBestRearCamera(devices: CameraDeviceInfo[]): CameraDeviceInfo | null {
  if (!Array.isArray(devices) || devices.length === 0) return null;

  const nonFront = devices.filter(d => !isFrontCameraLabel(d.label));
  const pool = nonFront.length > 0 ? nonFront : devices;

  const scoreCamera = (label: string): number => {
    const l = (label || '').toLowerCase();
    let score = 0;
    if (l.includes('back') || l.includes('rear') || l.includes('environment')) score += 50;
    if (l.includes('camera2 0') || l.includes('back camera') || l.includes('main') || l.includes('wide')) {
      score += 20;
    }
    if (l.includes('ultra') || l.includes('0.5') || l.includes('macro') || l.includes('depth') || l.includes('tele')) {
      score -= 15;
    }
    if (isFrontCameraLabel(l)) score -= 100;
    return score;
  };

  return [...pool].sort((a, b) => scoreCamera(b.label) - scoreCamera(a.label))[0] ?? null;
}

/**
 * Computes a safe rectangular scan box for html5-qrcode that NEVER exceeds the video viewfinder
 * on narrow mobile screens (including iPhone SE 320px viewports) while staying wide enough for
 * 1D Code-128 hangtag barcodes and QR codes.
 */
export function computeSafeQrBox(
  viewfinderWidth: number,
  viewfinderHeight: number
): { width: number; height: number } {
  const safeW = Math.max(120, Math.floor(viewfinderWidth || 280));
  const safeH = Math.max(100, Math.floor(viewfinderHeight || 220));

  // Keep generous horizontal scan band (>=94% width) so 1D Code-128 quiet zones are never clipped
  const maxAllowedW = Math.max(80, safeW - 8);
  const maxAllowedH = Math.max(70, safeH - 16);

  const targetW = Math.min(maxAllowedW, Math.max(180, Math.floor(safeW * 0.95)));
  const targetH = Math.min(maxAllowedH, Math.max(110, Math.min(230, Math.floor(safeH * 0.6))));

  return {
    width: Math.min(targetW, maxAllowedW),
    height: Math.min(targetH, maxAllowedH),
  };
}

export interface RearCameraStartStrategy {
  /** Strictly 1-key constraint object required by html5-qrcode's createVideoConstraints(). */
  cameraConfig: MediaTrackConstraints;
  /** Optional full MediaTrackConstraints passed via html5-qrcode's config.videoConstraints. */
  videoConstraints?: MediaTrackConstraints;
}

/**
 * Strictly 1-key rear camera identifiers accepted by html5-qrcode's first argument (`cameraIdOrConfig`).
 * Passing more than 1 key in `cameraIdOrConfig` throws synchronously inside html5-qrcode and leaves its
 * internal state machine stuck in TRANSITIONING ("Cannot transition to a new state, already under transition").
 */
export function buildRearCameraStartConfigs(): MediaTrackConstraints[] {
  return [
    { facingMode: { exact: 'environment' } },
    { facingMode: 'environment' },
  ];
}

/**
 * Ordered rear camera start strategies for html5-qrcode:
 * 1. Exact rear camera + 720p HD via `videoConstraints` (sharp 1D bars up front without post-start resize).
 * 2. Exact rear camera (default resolution fallback for older phones).
 * 3. Ideal rear camera + 720p HD via `videoConstraints` (tablets/desktops).
 * 4. Ideal rear camera (universal fallback).
 */
export function buildRearCameraStartStrategies(): RearCameraStartStrategy[] {
  return [
    {
      cameraConfig: { facingMode: { exact: 'environment' } },
      videoConstraints: {
        facingMode: { exact: 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    },
    {
      cameraConfig: { facingMode: { exact: 'environment' } },
    },
    {
      cameraConfig: { facingMode: 'environment' },
      videoConstraints: {
        facingMode: 'environment',
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    },
    {
      cameraConfig: { facingMode: 'environment' },
    },
  ];
}

/**
 * Post-start video track enhancement requesting continuous autofocus ONLY (never resizes
 * width/height post-start, which would desynchronize html5-qrcode's canvas crop box).
 */
export function buildPostStartCameraConstraints(): MediaTrackConstraints {
  return {
    advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
  };
}
