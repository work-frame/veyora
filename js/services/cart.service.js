/**
 * Cart Service — the API is authoritative; CONFIG.shopSource can select the mock preview.
 * An item's `id` is what to change or remove: the variant, or in the mock the product.
 */

import { CONFIG } from '../config.js';
import { apiCartService } from './cart.api.js';
import { mockCartService } from '../mock/cart.mock.js';

export const cartService = CONFIG.shopSource === 'api' ? apiCartService : mockCartService;
