import { parseEnv } from '../config/env.ts';
import { startServer } from '../start.ts';
import { testOrderMethods } from './test-order-method.ts';

/** The development server (npm run dev). Not part of the build. */
const env = parseEnv(process.env);
if (env.NODE_ENV === 'production') throw new Error('This is the development server. In production, use npm start.');
const paymentMethods = testOrderMethods(env, process.env.NODE_ENV);
// Without test orders this is an ordinary server, which refuses a database that holds them:
// their waiting emails must not reach whatever mail server is configured now.
await startServer(env, paymentMethods.length > 0 ? { paymentMethods } : undefined);
