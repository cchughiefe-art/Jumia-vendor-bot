import test from 'node:test';
import assert from 'node:assert/strict';
import { createFeedActivity } from '../src/telegram/feed-activity.js';

function setup() {
  const values = new Map();
  let clock = 1000;
  const service = createFeedActivity({
    store: {
      get: key => values.get(key),
      set: (key, value) => values.set(key, value)
    },
    now: () => ++clock
  });
  return { service, values };
}

test('records feed activity newest first and preserves an existing SKU', () => {
  const { service, values } = setup();
  service.record('feed-1', 'Submitted', 'SKU-1');
  service.record('feed-2', 'Failed');
  service.record('feed-1', 'Completed');
  const history = values.get('telegramFeedActivity');
  assert.equal(history.length, 2);
  assert.equal(history[0].status, 'Completed');
  assert.equal(history[0].sku, 'SKU-1');
  assert.equal(history[1].id, 'feed-2');
});

test('keeps only the latest fifty feed activity entries', () => {
  const { service, values } = setup();
  for (let i = 0; i < 60; i++) service.record('feed-' + i, 'Submitted');
  const history = values.get('telegramFeedActivity');
  assert.equal(history.length, 50);
  assert.equal(history[0].id, 'feed-59');
  assert.equal(history.at(-1).id, 'feed-10');
});

test('remembers only valid feed UUIDs and persists stock update context', () => {
  const { service, values } = setup();
  assert.equal(service.remember('Feed: not-a-uuid'), undefined);
  const id = '123e4567-e89b-12d3-a456-426614174000';
  const update = { variant: { id: 'v1', sku: 'SKU-1' }, target: 12 };
  assert.equal(service.remember('Accepted. Feed: ' + id, update), id);
  assert.equal(values.get('telegramLatestFeed'), id);
  assert.deepEqual(values.get('stockFeed:' + id), update);
  assert.equal(values.get('telegramFeedActivity')[0].sku, 'SKU-1');
});

test('remembers feed activity without stock context', () => {
  const { service, values } = setup();
  const id = '123e4567-e89b-12d3-a456-426614174000';
  assert.equal(service.remember('Feed: ' + id), id);
  assert.equal(values.get('stockFeed:' + id), undefined);
  assert.equal(values.get('telegramFeedActivity')[0].status, 'Submitted');
});
