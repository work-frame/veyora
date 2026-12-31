import assert from 'node:assert/strict';
import test from 'node:test';
import { MOCK_PRODUCTS } from '../js/mock/products.mock.js';

test('remediated product photography points to four distinct real-photo sources', () => {
  const expectedPhotoIds = {
    'prod-2': 'photo-1790427663698-4bc15e928515',
    'prod-3': 'photo-1613666517563-d19a4585d1fe',
    'prod-5': 'photo-1791896469532-892edafde564',
    'prod-6': 'photo-1522844831948-ec9400db7659',
  };

  for (const [productId, photoId] of Object.entries(expectedPhotoIds)) {
    const product = MOCK_PRODUCTS.find((item) => item.id === productId);
    assert.ok(product, `fixture ${productId} should exist`);
    assert.match(product.images?.[0]?.url || '', new RegExp(photoId));
    assert.match(product.images?.[0]?.url || '', /images\.unsplash\.com/);
  }

  const remediatedUrls = Object.keys(expectedPhotoIds).map((productId) => MOCK_PRODUCTS.find((item) => item.id === productId).images[0].url);
  assert.equal(new Set(remediatedUrls).size, remediatedUrls.length, 'remediated products must not share a photograph');
});
