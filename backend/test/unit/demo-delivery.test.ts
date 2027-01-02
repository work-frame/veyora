import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptsDemoDelivery, assertShopEnvironment, parseEnv } from '../../src/config/env.ts';

const settings = { PUBLIC_ORIGIN: 'https://shop.example', SMTP_URL: 'smtp://localhost:1025', MAIL_FROM: 'shop@veyora.example' };

test('only staging in review mode accepts demonstration names in the delivery history', () => {
  const accepted = new Set<string>();
  for (const DATABASE_URL of ['postgresql://u:p@localhost:5432/db', 'postgresql://u:p@db.example:5432/db?sslmode=verify-full']) for (const NODE_ENV of ['development', 'test', 'production']) {
    for (const SHOP_ENVIRONMENT of [undefined, 'staging', 'production']) for (const REVIEW_MODE of [undefined, 'true', 'false']) {
      const env = parseEnv({ ...settings, DATABASE_URL, NODE_ENV, SHOP_ENVIRONMENT, REVIEW_MODE });
      if (!acceptsDemoDelivery(env)) continue;
      accepted.add(`${SHOP_ENVIRONMENT} ${REVIEW_MODE}`);
      assertShopEnvironment(env);
    }
  }
  assert.deepEqual([...accepted], ['staging true']);
  // Without parseEnv, text is not enough.
  assert.equal(acceptsDemoDelivery({ SHOP_ENVIRONMENT: 'staging', REVIEW_MODE: 'true' as unknown as boolean }), false);
});
