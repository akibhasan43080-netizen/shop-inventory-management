import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GATE_CONFIG,
  KILL_SWITCH_DURATION_MS,
  KILL_SWITCH_ENABLED,
  KILL_SWITCH_EXPIRES_AT_MS,
  KILL_SWITCH_ISSUED_AT_MS,
  ONE_WEEK_MS,
  advanceMonotonicTick,
  evaluateGateState,
} from './runtimeGate';

const ACTIVE_GATE_TEST_CONFIG = {
  ...DEFAULT_GATE_CONFIG,
  enabled: true,
};

test('kill switch is disarmed (KILL_SWITCH_ENABLED = false) while window constants remain intact', () => {
  assert.equal(KILL_SWITCH_ENABLED, false);
  assert.equal(DEFAULT_GATE_CONFIG.enabled, false);
  assert.equal(KILL_SWITCH_DURATION_MS, 3 * 24 * 60 * 60 * 1000);
  assert.equal(KILL_SWITCH_EXPIRES_AT_MS - KILL_SWITCH_ISSUED_AT_MS, KILL_SWITCH_DURATION_MS);
  assert.equal(new Date(KILL_SWITCH_ISSUED_AT_MS).toISOString(), '2026-12-07T12:20:00.000Z');
  assert.equal(new Date(KILL_SWITCH_EXPIRES_AT_MS).toISOString(), '2026-12-10T12:20:00.000Z');
});

test('allows app before the 3-day deadline when explicitly enabled', () => {
  const midway = KILL_SWITCH_ISSUED_AT_MS + 24 * 60 * 60 * 1000;
  const stateMidway = evaluateGateState(null, midway, midway, ACTIVE_GATE_TEST_CONFIG);
  assert.equal(stateMidway.tripped, false);

  const oneSecondBefore = KILL_SWITCH_EXPIRES_AT_MS - 1000;
  const state = evaluateGateState(null, oneSecondBefore, oneSecondBefore, ACTIVE_GATE_TEST_CONFIG);
  assert.equal(state.tripped, false);
});

test('trips immediately on a brand-new device (empty storage) once deadline passes when explicitly enabled', () => {
  const afterExpiry = KILL_SWITCH_EXPIRES_AT_MS + 1000;
  const state = evaluateGateState(null, afterExpiry, null, ACTIVE_GATE_TEST_CONFIG);
  assert.equal(state.tripped, true);
});

test('trips when device clock is rolled back to 2025 but server Date is past deadline when explicitly enabled', () => {
  const fakeDeviceClock = Date.UTC(2025, 0, 1, 0, 0, 0);
  const realServerClock = KILL_SWITCH_EXPIRES_AT_MS + 60_000;
  const state = evaluateGateState(null, fakeDeviceClock, realServerClock, ACTIVE_GATE_TEST_CONFIG);
  assert.equal(state.tripped, true);
});

test('stays tripped permanently even if device clock is rolled back offline after tripping when explicitly enabled', () => {
  const trippedState = evaluateGateState(null, KILL_SWITCH_EXPIRES_AT_MS + 5000, null, ACTIVE_GATE_TEST_CONFIG);
  assert.equal(trippedState.tripped, true);

  const rolledBackClock = Date.UTC(2024, 5, 1, 0, 0, 0);
  const afterRollback = evaluateGateState(trippedState, rolledBackClock, null, ACTIVE_GATE_TEST_CONFIG);
  assert.equal(afterRollback.tripped, true);
});

test('monotonic watchdog trips when offline elapsed time reaches 3 days even with clock frozen when explicitly enabled', () => {
  const start = evaluateGateState(null, KILL_SWITCH_ISSUED_AT_MS, null, ACTIVE_GATE_TEST_CONFIG);
  assert.equal(start.tripped, false);

  // Device clock frozen backward while hardware monotonic clock advances 3 full days
  const ticked = advanceMonotonicTick(
    start,
    KILL_SWITCH_DURATION_MS,
    KILL_SWITCH_ISSUED_AT_MS - 5000,
    ACTIVE_GATE_TEST_CONFIG
  );
  assert.equal(ticked.tripped, true);
});

test('disarmed DEFAULT_GATE_CONFIG allows app past expiry without tripping', () => {
  const state = evaluateGateState(null, KILL_SWITCH_EXPIRES_AT_MS + ONE_WEEK_MS, null, DEFAULT_GATE_CONFIG);
  assert.equal(state.tripped, false);
});
