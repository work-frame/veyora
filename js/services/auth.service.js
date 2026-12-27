/**
 * Auth Service — the API is authoritative; CONFIG.authSource can select the mock preview.
 */

import { CONFIG } from '../config.js';
import { apiAuthService } from './auth.api.js';
import { mockAuthService } from '../mock/auth.mock.js';

export const authService = CONFIG.authSource === 'api' ? apiAuthService : mockAuthService;
