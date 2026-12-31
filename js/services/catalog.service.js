/**
 * Catalog Service — the API is authoritative; CONFIG.shopSource can select the mock preview.
 */

import { CONFIG } from '../config.js';
import { apiCatalogService } from './catalog.api.js';
import { mockCatalogService } from '../mock/catalog.mock.js';

export const catalogService = CONFIG.shopSource === 'api' ? apiCatalogService : mockCatalogService;
