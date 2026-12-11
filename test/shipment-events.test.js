import test from 'node:test';
import assert from 'node:assert/strict';
import { decideShipmentEvents } from '../src/orders/shipment-events.js';

const state = (id, status) => ({ id, status });

test('first ready-to-ship transition emits one ready event', () => {
  const result = decideShipmentEvents({
    previous: { fingerprint: 'old', history: [{ states: [state('a', 'PENDING')] }] },
    states: [state('a', 'READY_TO_SHIP')],
    oldStates: [state('a', 'PENDING')], same: false,
  });
  assert.equal(result.readyTransition, true);
  assert.equal(result.statusEvent, true);
  assert.equal(result.cancellationEvent, false);
});

test('repeat ready items do not create duplicate status notifications', () => {
  const previous = { readyAlerted: true, history: [{ states: [state('a', 'READY_TO_SHIP')] }] };
  const result = decideShipmentEvents({ previous, states: [state('a', 'READY_TO_SHIP')], oldStates: previous.history[0].states, same: true });
  assert.equal(result.readyTransition, false);
  assert.equal(result.statusEvent, false);
});

test('genuine shipped transition creates a status event', () => {
  const previous = { readyAlerted: true, history: [{ states: [state('a', 'READY_TO_SHIP')] }] };
  const result = decideShipmentEvents({ previous, states: [state('a', 'SHIPPED')], oldStates: previous.history[0].states, same: false });
  assert.equal(result.statusEvent, true);
});

test('cancellation changes are detected once and retain legacy replay handling', () => {
  const previous = { updatesVersion: 2, history: [{ states: [state('a', 'PENDING')] }] };
  const first = decideShipmentEvents({ previous, states: [state('a', 'CANCELED')], oldStates: previous.history[0].states, same: false });
  assert.equal(first.cancellationEvent, true);
  assert.equal(first.hadCancellation, false);
  const replay = decideShipmentEvents({ previous: { ...previous, lastUpdate: 'cancellation' }, states: [state('a', 'CANCELED')], oldStates: [state('a', 'CANCELED')], same: true });
  assert.equal(replay.cancellationEvent, true);
});
