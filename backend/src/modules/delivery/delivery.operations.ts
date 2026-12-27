import type { Operation } from '../../http/openapi.ts';
import {
  areaResponse, areasResponse, changesQuery, changesResponse, configurationResponse, createAreaBody, createMethodBody, methodResponse, optionsQuery,
  optionsResponse, savedRatesResponse, savedStatesResponse, saveRatesBody, saveStatesBody, updateAreaBody, updateMethodBody,
} from './delivery.schemas.ts';

export const deliveryOperations: Operation[] = [
  { method: 'get', path: '/delivery-areas', summary: 'Areas that can be ordered to now, by state', access: 'public', status: 200, data: areasResponse },
  { method: 'get', path: '/delivery-options', summary: 'Methods and fees for one area', access: 'public', status: 200, query: optionsQuery, data: optionsResponse },
  { method: 'get', path: '/admin/delivery', summary: 'The whole delivery configuration, with warnings', access: 'admin', status: 200, data: configurationResponse },
  { method: 'put', path: '/admin/delivery/states', summary: 'Switch states on or off; all or none', access: 'admin', status: 200, body: saveStatesBody, data: savedStatesResponse },
  { method: 'post', path: '/admin/delivery/areas', summary: 'Create an area', access: 'admin', status: 201, body: createAreaBody, data: areaResponse },
  { method: 'patch', path: '/admin/delivery/areas/{id}', summary: 'Edit an area. A text change needs changesTerms.', access: 'admin', status: 200, body: updateAreaBody, data: areaResponse },
  { method: 'post', path: '/admin/delivery/methods', summary: 'Create a method', access: 'admin', status: 201, body: createMethodBody, data: methodResponse },
  { method: 'patch', path: '/admin/delivery/methods/{id}', summary: 'Edit a method. A text change needs changesTerms.', access: 'admin', status: 200, body: updateMethodBody, data: methodResponse },
  { method: 'put', path: '/admin/delivery/rates', summary: 'Create or change up to 50 fees; all or none', access: 'admin', status: 200, body: saveRatesBody, data: savedRatesResponse },
  { method: 'get', path: '/admin/delivery/changes', summary: 'History of every change, newest first', access: 'admin', status: 200, query: changesQuery, data: changesResponse },
];
