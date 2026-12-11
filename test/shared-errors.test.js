import test from 'node:test';
import assert from 'node:assert/strict';
import { networkFailureCode } from '../src/shared/errors.js';

test('network errors prefer valid HTTP status codes', () => {
  assert.equal(networkFailureCode({ status: 503, code: 'ECONNRESET' }), 'HTTP_503');
});
test('network errors normalize nested and direct codes', () => {
  assert.equal(networkFailureCode({ cause: { code: 'ECONNRESET' } }), 'ECONNRESET');
  assert.equal(networkFailureCode({ code: 'ETIMEDOUT' }), 'ETIMEDOUT');
});
test('network errors reject unsafe codes and provide a stable fallback', () => {
  assert.equal(networkFailureCode({ code: 'bad code!' }), 'UnknownError');
  assert.equal(networkFailureCode({}), 'UnknownError');
});
