import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Express } from 'express';
import type { AppDependencies } from '../src/app.ts';
import { createLogger } from '../src/lib/logger.ts';
import { createDiskImageStorage } from '../src/modules/media/image-storage.ts';

export const silentLogger = createLogger({ LOG_LEVEL: 'silent' });

export const testEnv: AppDependencies['env'] = {
  NODE_ENV: 'test',
  AUTH_SECRET: 'a secret that only the tests use, and nothing else',
  PROXY_SECRET: undefined,
  TRUST_PROXY_HOPS: 0,
  PUBLIC_ORIGIN: 'http://veyora.test',
  SERVE_FRONTEND: false,
  UPLOAD_DIR: mkdtempSync(join(tmpdir(), 'veyora-test-')),
};
process.on('exit', () => rmSync(testEnv.UPLOAD_DIR, { recursive: true, force: true }));

export const testImages = createDiskImageStorage(testEnv.UPLOAD_DIR, testEnv.PUBLIC_ORIGIN);

/** Runs an app on a random port for the duration of the callback. */
export async function withServer(app: Express, run: (baseUrl: string) => Promise<void>): Promise<void> {
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
