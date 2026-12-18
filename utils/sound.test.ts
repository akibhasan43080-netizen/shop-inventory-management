import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureAudioContextRunning } from './sound';

test('ensureAudioContextRunning resumes suspended AudioContext before playing scan tones', async () => {
  let resumeCalls = 0;
  const mockCtx = {
    state: 'suspended' as AudioContextState,
    currentTime: 0,
    async resume() {
      resumeCalls += 1;
      this.state = 'running';
    },
  };

  const ready = await ensureAudioContextRunning(mockCtx);
  assert.equal(ready, true);
  assert.equal(resumeCalls, 1);
  assert.equal(mockCtx.state, 'running');
});

test('ensureAudioContextRunning succeeds immediately when AudioContext is already running', async () => {
  let resumeCalls = 0;
  const mockCtx = {
    state: 'running' as AudioContextState,
    currentTime: 0,
    async resume() {
      resumeCalls += 1;
    },
  };

  const ready = await ensureAudioContextRunning(mockCtx);
  assert.equal(ready, true);
  assert.equal(resumeCalls, 0);
});

test('ensureAudioContextRunning returns false for null, closed, or rejected AudioContext resume', async () => {
  assert.equal(await ensureAudioContextRunning(null), false);

  assert.equal(
    await ensureAudioContextRunning({
      state: 'closed' as AudioContextState,
      currentTime: 0,
      async resume() {},
    }),
    false
  );

  assert.equal(
    await ensureAudioContextRunning({
      state: 'suspended' as AudioContextState,
      currentTime: 0,
      async resume() {
        throw new Error('Autoplay policy blocked');
      },
    }),
    false
  );
});
