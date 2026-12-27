import { z } from 'zod';
import type { Operation } from '../../http/openapi.ts';
import { adjustmentResponse, adjustStockBody, inventoryQuery, inventoryReportResponse, movementResponse, movementsQuery } from '../inventory/inventory.schemas.ts';
import { pageOf } from '../../lib/pagination.ts';
import {
  adminProductsQuery, categoryResponse, createCategoryBody, createProductBody, deleteProductResponse, productPageResponse,
  productResponse, productsQuery, relatedQuery, replaceVariantsBody, updateCategoryBody, updateProductBody,
} from './catalog.schemas.ts';

export const catalogOperations: Operation[] = [
  { method: 'get', path: '/categories', summary: 'Active categories', access: 'public', status: 200, data: z.array(categoryResponse) },
  { method: 'get', path: '/products', summary: 'Products on sale', access: 'public', status: 200, query: productsQuery, data: productPageResponse },
  { method: 'get', path: '/products/{slug}', summary: 'One product on sale', access: 'public', status: 200, data: productResponse },
  { method: 'get', path: '/products/{id}/related', summary: 'Related products', access: 'public', status: 200, query: relatedQuery, data: z.array(productResponse) },
  { method: 'get', path: '/admin/categories', summary: 'All categories', access: 'admin', status: 200, data: z.array(categoryResponse) },
  { method: 'post', path: '/admin/categories', summary: 'Create a category', access: 'admin', status: 201, body: createCategoryBody, data: categoryResponse },
  { method: 'patch', path: '/admin/categories/{id}', summary: 'Edit a category', access: 'admin', status: 200, body: updateCategoryBody, data: categoryResponse },
  { method: 'delete', path: '/admin/categories/{id}', summary: 'Delete an unused category', access: 'admin', status: 200, data: z.literal(true) },
  { method: 'get', path: '/admin/products', summary: 'All products', access: 'admin', status: 200, query: adminProductsQuery, data: productPageResponse },
  { method: 'post', path: '/admin/products', summary: 'Create a product', access: 'admin', status: 201, body: createProductBody, data: productResponse },
  { method: 'get', path: '/admin/products/{id}', summary: 'One product, including inactive variants', access: 'admin', status: 200, data: productResponse },
  { method: 'patch', path: '/admin/products/{id}', summary: 'Edit a product. Stock cannot be changed here.', access: 'admin', status: 200, body: updateProductBody, data: productResponse },
  { method: 'delete', path: '/admin/products/{id}', summary: 'Delete, or archive if it has stock history', access: 'admin', status: 200, data: deleteProductResponse },
  { method: 'put', path: '/admin/products/{id}/variants', summary: 'Replace options and variants', access: 'admin', status: 200, body: replaceVariantsBody, data: productResponse },
  { method: 'post', path: '/admin/images', summary: 'Upload an image; the body is the file', access: 'admin', status: 201, data: z.object({ storageKey: z.string(), url: z.string() }) },
  { method: 'get', path: '/admin/inventory', summary: 'Stock report', access: 'admin', status: 200, query: inventoryQuery, data: inventoryReportResponse },
  { method: 'get', path: '/admin/inventory/movements', summary: 'Stock history', access: 'admin', status: 200, query: movementsQuery, data: pageOf(movementResponse) },
  { method: 'post', path: '/admin/variants/{id}/stock-adjustments', summary: 'Add, subtract or set stock', access: 'admin', status: 201, body: adjustStockBody, data: adjustmentResponse },
];
