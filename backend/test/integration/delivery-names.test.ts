import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import { assertNoTestData } from '../../src/modules/orders/test-orders.ts';
import { setUpAdmin } from './catalog-fixtures.ts';
import { ok } from './delivery-fixtures.ts';
import { createHarness } from './harness.ts';

const h = await createHarness('delivery_names');
after(() => h.close());
const admin = await setUpAdmin(h);

test('an administrator cannot add or choose a name that the real shop would refuse for ever', async () => {
  const method = await ok<any>(admin.post('/admin/delivery/methods', { name: 'Sample standard' }), 201);
  const area = await ok<any>(admin.post('/admin/delivery/areas', { state: 'Lagos', name: 'Sample Ikeja', covers: 'Ikeja' }), 201);
  const before = await ok<any>(admin.get('/admin/delivery'));

  for (const name of ['DEMO Ikeja', '  DEMO Ikeja']) {
    for (const res of [
      await admin.post('/admin/delivery/methods', { name }),
      await admin.post('/admin/delivery/areas', { state: 'Lagos', name, covers: 'Ikeja' }),
      await admin.patch(`/admin/delivery/methods/${method.id}`, { name, changesTerms: true, version: method.version }),
      await admin.patch(`/admin/delivery/areas/${area.id}`, { name, changesTerms: true, version: area.version }),
    ]) {
      assert.equal(res.status, 400);
      assert.match(res.body.error.fieldErrors.name, /cannot start with "DEMO".*"Sample"/);
    }
  }
  assert.deepEqual(await ok<any>(admin.get('/admin/delivery')), before, 'nothing was saved');
  await assertNoTestData(h.db);
});

test('other names are not affected, and neither is an area without a name', async () => {
  for (const name of ['Demo Ikeja', 'DEMOCRACY Estate', 'The DEMO area']) await ok(admin.post('/admin/delivery/areas', { state: 'Lagos', name, covers: 'Ikeja' }), 201);
  await ok(admin.post('/admin/delivery/areas', { state: 'Ogun', isStatewide: true }), 201);
  await assertNoTestData(h.db);
});

test('what already has such a name can still be switched off, described and renamed', async () => {
  const { id } = await h.db.insertInto('delivery_methods').values({ name: 'DEMO Standard', is_active: true, updated_by: (await h.db.selectFrom('users').select('id').where('role', '=', 'admin').executeTakeFirstOrThrow()).id }).returning('id').executeTakeFirstOrThrow();
  let method = await ok<any>(admin.patch(`/admin/delivery/methods/${id}`, { isActive: false, version: 1 }));
  method = await ok<any>(admin.patch(`/admin/delivery/methods/${id}`, { description: 'Invented', changesTerms: true, version: method.version }));
  await ok(admin.patch(`/admin/delivery/methods/${id}`, { name: 'Sample express', changesTerms: true, version: method.version }));
  await assert.rejects(assertNoTestData(h.db), /demonstration delivery fees/);
  await assertNoTestData(h.db, { acceptsDemoDelivery: true });
});
