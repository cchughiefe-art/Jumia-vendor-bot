import test from 'node:test';
import assert from 'node:assert/strict';
import { readDigits, readInteger } from '../src/config/environment.js';

test('readDigits accepts optional empty values and valid international digits', () => {
  assert.equal(readDigits({}, 'OWNER_PHONE'), '');
  assert.equal(readDigits({ OWNER_PHONE: '2348012345678' }, 'OWNER_PHONE'), '2348012345678');
});

test('readDigits rejects missing required values and malformed numbers', () => {
  assert.throws(() => readDigits({}, 'OWNER_PHONE', true), /OWNER_PHONE/);
  for (const value of ['+2348012345678', '123', '234801234567890123', 'abc']) {
    assert.throws(() => readDigits({ OWNER_PHONE: value }, 'OWNER_PHONE'), /OWNER_PHONE/);
  }
});

test('readInteger applies defaults and enforces integer bounds', () => {
  assert.equal(readInteger({}, 'POLL_SECONDS', 30, 15, 3600), 30);
  assert.equal(readInteger({ POLL_SECONDS: '45' }, 'POLL_SECONDS', 30, 15, 3600), 45);
  for (const value of ['14', '3601', '1.5', 'nope']) {
    assert.throws(() => readInteger({ POLL_SECONDS: value }, 'POLL_SECONDS', 30, 15, 3600), /POLL_SECONDS/);
  }
});

test('readInteger validates the operations server port', () => {
  assert.equal(readInteger({}, 'PORT', 3000, 1, 65535), 3000);
  assert.equal(readInteger({ PORT: '8080' }, 'PORT', 3000, 1, 65535), 8080);
  for (const value of ['0', '65536', '3.5', 'invalid']) {
    assert.throws(() => readInteger({ PORT: value }, 'PORT', 3000, 1, 65535), /PORT/);
  }
});
