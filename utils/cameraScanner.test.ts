import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyCameraError,
  isFrontCameraLabel,
  selectBestRearCamera,
  computeSafeQrBox,
  detectCameraPlatform,
  buildRearCameraStartConfigs,
  buildRearCameraStartStrategies,
  buildPostStartCameraConstraints,
} from './cameraScanner';

test('classifyCameraError accurately detects permission denial, insecure context, in-use, and missing camera', () => {
  assert.equal(
    classifyCameraError({ name: 'NotAllowedError', message: 'Permission denied' }),
    'PERMISSION_DENIED'
  );
  assert.equal(
    classifyCameraError(new Error('Permission dismissed by user')),
    'PERMISSION_DENIED'
  );
  assert.equal(
    classifyCameraError(new Error('anything'), { isSecureContext: false }),
    'INSECURE_CONTEXT'
  );
  assert.equal(
    classifyCameraError({ name: 'NotReadableError', message: 'Could not start video source' }),
    'CAMERA_IN_USE'
  );
  assert.equal(
    classifyCameraError({ name: 'OverconstrainedError', message: 'exact facingMode failed' }),
    'NO_CAMERA'
  );
});

test('selectBestRearCamera excludes front/selfie cameras and prefers standard back lens over ultra-wide', () => {
  assert.equal(isFrontCameraLabel('Front Camera'), true);
  assert.equal(isFrontCameraLabel('FaceTime HD Camera'), true);
  assert.equal(isFrontCameraLabel('Back Dual Wide Camera'), false);

  const iphoneDevices = [
    { id: 'front-1', label: 'Front Camera' },
    { id: 'back-ultra', label: 'Back Ultra Wide Camera' },
    { id: 'back-main', label: 'Back Camera' },
  ];
  assert.equal(selectBestRearCamera(iphoneDevices)?.id, 'back-main');

  const androidDevices = [
    { id: 'cam-front', label: 'camera2 1, facing front' },
    { id: 'cam-back', label: 'camera2 0, facing back' },
  ];
  assert.equal(selectBestRearCamera(androidDevices)?.id, 'cam-back');
});

test('computeSafeQrBox always stays strictly within mobile and desktop viewfinders and maximizes 1D bar width', () => {
  for (const [w, h] of [
    [260, 180],
    [320, 240],
    [390, 280],
    [680, 420],
  ]) {
    const box = computeSafeQrBox(w, h);
    assert.ok(box.width > 0 && box.width < w, `width ${box.width} should be < ${w}`);
    assert.ok(box.height > 0 && box.height < h, `height ${box.height} should be < ${h}`);
    assert.ok(box.width >= Math.floor(w * 0.8), `1D scan width should use >=80% of ${w}`);
  }
});

test('detectCameraPlatform detects iOS, Android, and desktop user agents and camera configs keep 1-key html5-qrcode contract', () => {
  assert.equal(
    detectCameraPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15'),
    'ios'
  );
  assert.equal(
    detectCameraPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36'),
    'android'
  );
  assert.equal(
    detectCameraPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/125.0'),
    'desktop'
  );

  // Every cameraConfig passed to html5-qrcode start() MUST have strictly 1 key to avoid internal state lockup
  const configs = buildRearCameraStartConfigs();
  assert.equal(configs.length, 2);
  for (const cfg of configs) {
    assert.equal(Object.keys(cfg).length, 1);
  }
  assert.deepEqual(configs[0], { facingMode: { exact: 'environment' } });
  assert.deepEqual(configs[1], { facingMode: 'environment' });

  const strategies = buildRearCameraStartStrategies();
  assert.equal(strategies.length, 4);
  for (const strat of strategies) {
    assert.equal(Object.keys(strat.cameraConfig).length, 1);
  }
  assert.deepEqual(strategies[0].cameraConfig, { facingMode: { exact: 'environment' } });
  assert.deepEqual(strategies[0].videoConstraints, {
    facingMode: { exact: 'environment' },
    width: { ideal: 1280 },
    height: { ideal: 720 },
  });
  assert.equal(strategies[1].videoConstraints, undefined);
  assert.deepEqual(strategies[2].cameraConfig, { facingMode: 'environment' });
  assert.deepEqual(strategies[2].videoConstraints, {
    facingMode: 'environment',
    width: { ideal: 1280 },
    height: { ideal: 720 },
  });
  assert.equal(strategies[3].videoConstraints, undefined);

  const postConstraints = buildPostStartCameraConstraints() as {
    width?: { ideal?: number };
    height?: { ideal?: number };
    advanced?: Array<Record<string, unknown>>;
  };
  assert.equal(postConstraints.width, undefined);
  assert.equal(postConstraints.height, undefined);
  assert.equal(postConstraints.advanced?.[0]?.focusMode, 'continuous');
});
