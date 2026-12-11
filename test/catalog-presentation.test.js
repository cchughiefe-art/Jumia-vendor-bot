import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogPhoto, itemMoney, jumiaPhoto, money } from '../src/catalog/presentation.js';

test('Jumia photo URLs require HTTPS and an approved host', () => {
  assert.equal(jumiaPhoto('https://ng.jumia.is/product.jpg'), 'https://ng.jumia.is/product.jpg');
  assert.equal(jumiaPhoto('https://vendorcenter.jumia.com/photo.jpg'), 'https://vendorcenter.jumia.com/photo.jpg');
  assert.equal(jumiaPhoto('http://ng.jumia.is/product.jpg'), undefined);
  assert.equal(jumiaPhoto('https://evil.example/product.jpg'), undefined);
  assert.equal(jumiaPhoto('https://user:pass@ng.jumia.is/product.jpg'), undefined);
  assert.equal(jumiaPhoto('https://ng.jumia.is:8443/product.jpg'), undefined);
});
test('catalog photo prefers a primary variant image before product images', () => {
  assert.equal(catalogPhoto({ images: [{ url: 'https://ng.jumia.is/product.jpg', primary: true }] }, {
    images: [{ url: 'https://ng.jumia.is/variant.jpg', primary: true }]
  }), 'https://ng.jumia.is/variant.jpg');
  assert.equal(catalogPhoto({ images: [{ url: 'https://ng.jumia.is/product.jpg' }] }, {}), 'https://ng.jumia.is/product.jpg');
  assert.equal(catalogPhoto({}, {}), undefined);
});
test('price presentation preserves local currency and handles missing values', () => {
  assert.equal(itemMoney({ paidPriceLocal: 1200, country: { currencyCode: 'NGN' } }), 'NGN 1200');
  assert.equal(itemMoney({ paidPrice: 12.5, country: { currencyCode: 'NGN' } }), 'Currency not provided 12.5');
  assert.equal(itemMoney({ paidPrice: { currency: 'USD', value: 12 } }), 'USD 12');
  assert.equal(money(null), 'Not provided');
});
