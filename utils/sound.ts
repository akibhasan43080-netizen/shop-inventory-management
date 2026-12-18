/**
 * Web Audio API synthesizer for barcode scan and transaction feedback.
 * Hardened against Chrome/Android & iOS Safari autoplay restrictions:
 * - `unlockScanAudio()` primes and unlocks the shared AudioContext synchronously on any user gesture.
 * - `playScanSuccessSound()` / `playAlertSound()` await `ctx.resume()` before scheduling oscillators
 *   so tones are never silently dropped when triggered from async camera callbacks or network lookups.
 */

interface MinimalAudioContextLike {
  state: AudioContextState | string;
  currentTime: number;
  resume: () => Promise<void>;
}

let audioCtx: AudioContext | null = null;
let audioUnlocked = false;

function resolveAudioContextClass(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: new () => AudioContext }).webkitAudioContext;
  return typeof ctor === 'function' ? ctor : null;
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!audioCtx || audioCtx.state === 'closed') {
    const AudioContextClass = resolveAudioContextClass();
    if (!AudioContextClass) return null;
    try {
      audioCtx = new AudioContextClass();
      audioUnlocked = false;
    } catch {
      return null;
    }
  }
  return audioCtx;
}

/**
 * Pure helper: guarantees an AudioContext is in `'running'` state before scheduling notes.
 * Returns true if running and ready to play, false if blocked/closed.
 */
export async function ensureAudioContextRunning(
  ctx: MinimalAudioContextLike | null | undefined
): Promise<boolean> {
  if (!ctx) return false;
  if (ctx.state === 'closed') return false;
  if (ctx.state === 'running') return true;
  try {
    await ctx.resume();
  } catch {
    return false;
  }
  return ctx.state === 'running';
}

/**
 * Must be called synchronously inside a user gesture (Start Camera tap, Search submit,
 * pointerdown/keydown on Scanner page) so subsequent camera decode callbacks can play
 * audio chimes reliably on iOS Safari, Android Chrome, and Desktop browsers.
 */
export function unlockScanAudio(): boolean {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;

  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    if (!audioUnlocked) {
      // Play a 1-sample silent buffer inside the gesture to permanently unlock iOS WebKit audio
      const silentBuffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = silentBuffer;
      source.connect(ctx.destination);
      source.start(0);
      audioUnlocked = true;
    }
    return true;
  } catch {
    return false;
  }
}

function triggerVibration(pattern: number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore vibration errors on unsupported browsers
  }
}

function scheduleSuccessChime(ctx: AudioContext): void {
  const now = ctx.currentTime + 0.01;

  // Crisp POS scanner beep: rising two-tone bell (1046Hz C6 -> 1568Hz G6)
  const osc1 = ctx.createOscillator();
  const gain1 = ctx.createGain();
  osc1.type = 'sine';
  osc1.frequency.setValueAtTime(1046, now);
  gain1.gain.setValueAtTime(0.001, now);
  gain1.gain.linearRampToValueAtTime(0.28, now + 0.012);
  gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
  osc1.connect(gain1);
  gain1.connect(ctx.destination);
  osc1.start(now);
  osc1.stop(now + 0.15);

  const osc2 = ctx.createOscillator();
  const gain2 = ctx.createGain();
  osc2.type = 'triangle';
  osc2.frequency.setValueAtTime(1568, now + 0.075);
  gain2.gain.setValueAtTime(0.001, now + 0.075);
  gain2.gain.linearRampToValueAtTime(0.28, now + 0.09);
  gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
  osc2.connect(gain2);
  gain2.connect(ctx.destination);
  osc2.start(now + 0.075);
  osc2.stop(now + 0.29);
}

function scheduleAlertTone(ctx: AudioContext): void {
  const now = ctx.currentTime + 0.01;

  // Distinct low double-buzz for invalid / not-found / already-sold barcode
  for (let i = 0; i < 2; i++) {
    const start = now + i * 0.14;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(300 - i * 40, start);
    osc.frequency.linearRampToValueAtTime(210 - i * 30, start + 0.11);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.2, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.115);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.12);
  }
}

/**
 * Play a crystal-clear boutique POS scanner ping (awaited resume guarantees sound even after async callbacks)
 */
export function playScanSuccessSound(): void {
  triggerVibration([70, 35, 70]);
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    if (ctx.state === 'running') {
      scheduleSuccessChime(ctx);
      return;
    }
    void ensureAudioContextRunning(ctx).then(ready => {
      if (ready) {
        try {
          scheduleSuccessChime(ctx);
        } catch (err) {
          console.warn('Audio playback error:', err);
        }
      }
    });
  } catch (err) {
    console.warn('Audio playback error:', err);
  }
}

/**
 * Play a clear double-buzz alert sound for not-found, duplicate, or error states
 */
export function playAlertSound(): void {
  triggerVibration([140]);
  try {
    const ctx = getOrCreateAudioContext();
    if (!ctx) return;
    if (ctx.state === 'running') {
      scheduleAlertTone(ctx);
      return;
    }
    void ensureAudioContextRunning(ctx).then(ready => {
      if (ready) {
        try {
          scheduleAlertTone(ctx);
        } catch (err) {
          console.warn('Audio playback error:', err);
        }
      }
    });
  } catch (err) {
    console.warn('Audio playback error:', err);
  }
}
