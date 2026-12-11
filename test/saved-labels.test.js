import test from 'node:test';
import assert from 'node:assert/strict';
import { activeSavedLabels, SAVED_LABEL_TTL_MS } from '../src/saved-labels.js';

test('saved A4 labels remain available before 30 minutes and expire at 30 minutes', () => {
  const created = 1_000_000;
  const entry = { id: 'label-1', expires: created + SAVED_LABEL_TTL_MS };
  assert.deepEqual(activeSavedLabels([entry], created + SAVED_LABEL_TTL_MS - 1), [entry]);
  assert.deepEqual(activeSavedLabels([entry], created + SAVED_LABEL_TTL_MS), []);
});

test('saved-label cleanup ignores malformed entries and retains only unexpired labels', () => {
  const now = 5_000;
  const live = { id: 'live', expires: now + 1 };
  assert.deepEqual(activeSavedLabels([null, {}, { expires: now }, live], now), [live]);
  assert.deepEqual(activeSavedLabels(undefined, now), []);
});
