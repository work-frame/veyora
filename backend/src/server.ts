import { parseEnv } from './config/env.ts';
import { startServer } from './start.ts';

/** The real server. Test orders exist only in src/dev/server.ts, which is not part of the build. */
const env = parseEnv(process.env);
if (env.ALLOW_TEST_ORDERS) throw new Error('ALLOW_TEST_ORDERS works only with the development server (npm run dev).');
await startServer(env);
