import assert from 'node:assert/strict';
import test from 'node:test';
import { assertShopEnvironment, confirmsEmails, parseEnv } from '../../src/config/env.ts';

const settings = { PUBLIC_ORIGIN: 'https://shop.example', SMTP_URL: 'smtp://localhost:1025', MAIL_FROM: 'shop@veyora.example' };

test('only staging in review mode registers without confirming the email, and every server that starts is consistent', () => {
  const without = new Set<string>();
  for (const DATABASE_URL of ['postgresql://u:p@localhost:5432/db', 'postgresql://u:p@db.example:5432/db?sslmode=verify-full']) for (const NODE_ENV of ['development', 'test', 'production']) {
    for (const SHOP_ENVIRONMENT of [undefined, 'staging', 'production']) for (const REVIEW_MODE of [undefined, 'true', 'false']) {
      const env = parseEnv({ ...settings, DATABASE_URL, NODE_ENV, SHOP_ENVIRONMENT, REVIEW_MODE });
      if (confirmsEmails(env)) continue;
      without.add(`${SHOP_ENVIRONMENT} ${REVIEW_MODE}`);
      assertShopEnvironment(env);
    }
  }
  assert.deepEqual([...without], ['staging true']);
});

test('values that only look right are refused, and never read as staging or as review mode', () => {
  const base = { ...settings, DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };
  for (const SHOP_ENVIRONMENT of ['', 'Staging', 'STAGING', ' staging', 'staging ', 'stage', 'true']) assert.throws(() => parseEnv({ ...base, SHOP_ENVIRONMENT, REVIEW_MODE: 'true' }), /SHOP_ENVIRONMENT/);
  for (const REVIEW_MODE of ['', 'TRUE', 'True', ' true', 'true ', '1', 'yes', 'on']) assert.throws(() => parseEnv({ ...base, SHOP_ENVIRONMENT: 'staging', REVIEW_MODE }), /REVIEW_MODE/);
  // Without parseEnv, text is not enough either.
  assert.equal(confirmsEmails({ SHOP_ENVIRONMENT: 'staging', REVIEW_MODE: 'true' as unknown as boolean }), true);
});
