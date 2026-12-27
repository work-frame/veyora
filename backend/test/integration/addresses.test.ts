import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sql } from 'kysely';
import { addressResponse, type AddressResponse } from '../../src/modules/addresses/addresses.schemas.ts';
import { MAX_ADDRESSES } from '../../src/modules/addresses/addresses.service.ts';
import { createHarness, type Client } from './harness.ts';

const h = await createHarness('addresses');
after(() => h.close());

let people = 0;
const newCustomer = async () => {
  const email = `address-${(people += 1)}@example.test`;
  const id = await h.createUser(email);
  return { id, client: await h.signIn(email) };
};
const home = {
  label: 'Home',
  recipientName: 'Ada Obi',
  phone: '0803 123 4567',
  street: '12 Allen Avenue',
  landmark: 'Opposite the bank',
  city: 'Ikeja',
  state: 'Lagos',
};
const save = async (client: Client, extra: object = {}): Promise<AddressResponse> => {
  const res = await client.post('/addresses', { ...home, ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return addressResponse.parse(res.body.data);
};
const list = async (client: Client): Promise<AddressResponse[]> => {
  const res = await client.get('/addresses');
  assert.equal(res.status, 200);
  return addressResponse.array().parse(res.body.data);
};
const labels = async (client: Client) => (await list(client)).map((a) => (a.isDefault ? `${a.label}*` : a.label));

test('an address is saved as typed, without outer spaces, and can be edited field by field', async () => {
  const { client } = await newCustomer();
  assert.deepEqual(await list(client), []);
  const saved = await save(client, { street: '  12 Allen Avenue ', city: 'Ìkẹjà' });
  const { id, createdAt, ...rest } = saved;
  assert.deepEqual(rest, { ...home, city: 'Ìkẹjà', isDefault: true });
  assert.ok(Date.parse(createdAt));
  assert.deepEqual(await list(client), [saved]);

  const res = await client.patch(`/addresses/${id}`, { landmark: '', state: 'FCT - Abuja' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { ...saved, landmark: '', state: 'FCT - Abuja' });
  assert.deepEqual(await list(client), [res.body.data]);

  const { landmark: _omit, ...withoutLandmark } = home;
  assert.equal((await client.post('/addresses', withoutLandmark)).body.data.landmark, '');
});

test('there is always exactly one default', async () => {
  const { client } = await newCustomer();
  const first = await save(client, { label: 'First', isDefault: false });
  const second = await save(client, { label: 'Second' });
  const third = await save(client, { label: 'Third', isDefault: true });
  assert.deepEqual(await labels(client), ['Third*', 'First', 'Second']);

  await client.patch(`/addresses/${second.id}`, { isDefault: true });
  assert.deepEqual(await labels(client), ['Second*', 'First', 'Third']);
  // The edit form always sends its checkbox. Unticking it must not leave nobody as the default.
  assert.equal((await client.patch(`/addresses/${second.id}`, { isDefault: false })).body.data.isDefault, true);
  assert.equal((await client.patch(`/addresses/${third.id}`, { city: 'Yaba' })).body.data.isDefault, false);

  assert.deepEqual((await client.delete(`/addresses/${second.id}`)).body.data, true);
  assert.deepEqual(await labels(client), ['First*', 'Third'], 'the oldest one takes over');
  await client.delete(`/addresses/${third.id}`);
  assert.deepEqual(await labels(client), ['First*']);
  await client.delete(`/addresses/${first.id}`);
  assert.deepEqual(await labels(client), []);
  assert.equal((await client.delete(`/addresses/${first.id}`)).status, 404);
});

test('customers can reach only their own addresses', async () => {
  const [ada, bola] = [await newCustomer(), await newCustomer()];
  const adas = await save(ada.client);
  const bolas = await save(bola.client, { label: 'Bola' });
  await h.createUser('address-admin@example.test', 'admin');
  const admin = await h.signIn('address-admin@example.test');

  const missing = await bola.client.patch('/addresses/00000000-0000-4000-8000-000000000000', { city: 'Kano' });
  for (const other of [bola.client, admin]) {
    const edit = await other.patch(`/addresses/${adas.id}`, { city: 'Kano', isDefault: true });
    assert.deepEqual([edit.status, edit.body], [404, missing.body], 'the same answer as for one that does not exist');
    assert.equal((await other.delete(`/addresses/${adas.id}`)).status, 404);
  }
  assert.equal((await bola.client.delete('/addresses/not-an-id')).status, 404);
  assert.deepEqual(await list(ada.client), [adas]);
  assert.deepEqual(await list(bola.client), [bolas]);
  assert.deepEqual(await list(admin), []);

  // An owner cannot be named, whether to give an address away or to take one.
  for (const extra of [{ userId: bola.id }, { user_id: bola.id }, { id: bolas.id }]) {
    assert.equal((await ada.client.post('/addresses', { ...home, ...extra })).status, 400);
    assert.equal((await ada.client.patch(`/addresses/${adas.id}`, extra)).status, 400);
  }
  const visitor = h.client();
  assert.equal((await visitor.get('/addresses')).status, 401);
  assert.equal((await visitor.post('/addresses', home)).status, 401);
  assert.equal((await visitor.patch(`/addresses/${adas.id}`, { city: 'Kano' })).status, 401);
  assert.equal((await visitor.delete(`/addresses/${adas.id}`)).status, 401);
  assert.equal((await ada.client.request('DELETE', `/addresses/${adas.id}`, undefined, { origin: 'https://evil.example' })).status, 403);
  assert.deepEqual(await list(ada.client), [adas]);
});

test('each field is checked, when saving and when editing', async () => {
  const { client } = await newCustomer();
  const { id } = await save(client);
  const wrong: Record<string, unknown[]> = {
    label: ['', ' a ', '😀', 'x'.repeat(51), null, 5],
    recipientName: ['', 'A', '😀', 'x'.repeat(121), null],
    phone: ['', '12345', '08031234', '+44 7700 900123', '0803 123 4567 ext 9', null],
    street: ['', '12 A', '😀😀😀', 'x'.repeat(201), null],
    landmark: ['x'.repeat(201), null],
    city: ['', 'A', '😀', 'x'.repeat(101), null],
    state: ['', 'lagos', 'Accra', null],
    isDefault: ['true', 1, null],
  };
  for (const [field, values] of Object.entries(wrong)) {
    for (const value of values) {
      for (const res of [await client.post('/addresses', { ...home, [field]: value }), await client.patch(`/addresses/${id}`, { [field]: value })]) {
        assert.equal(res.status, 400, `${field}: ${JSON.stringify(value)} gave ${res.status}`);
        assert.deepEqual(Object.keys(res.body.error.fieldErrors), [field]);
      }
    }
  }
  assert.deepEqual(Object.keys((await client.post('/addresses', {})).body.error.fieldErrors).sort(), ['city', 'label', 'phone', 'recipientName', 'state', 'street']);
  assert.equal((await client.post('/addresses', { ...home, city: 'Ike\0ja' })).status, 400);
  assert.equal((await list(client)).length, 1);

  // The longest values allowed fit in the table, also when every character is an emoji.
  const longest = { label: 'x'.repeat(50), recipientName: 'x'.repeat(120), street: '😀'.repeat(100), landmark: 'x'.repeat(200), city: 'x'.repeat(100) };
  await save(client, longest);
  const markup = '<script>alert(1)</script>';
  assert.equal((await save(client, { landmark: markup })).landmark, markup, 'stored as text; pages must insert it as text');
});

test('requests at the same moment cannot pass the limit or leave two defaults', async () => {
  const { id, client } = await newCustomer();
  await Promise.all(Array.from({ length: MAX_ADDRESSES - 2 }, (_, n) => save(client, { label: `Place ${n}`, isDefault: true })));
  const replies = await Promise.all(Array.from({ length: 6 }, () => client.post('/addresses', { ...home, isDefault: true })));
  assert.deepEqual(replies.map((r) => r.status).sort(), [201, 201, 409, 409, 409, 409]);
  const full = await list(client);
  assert.equal(full.length, MAX_ADDRESSES);
  assert.equal(full.filter((a) => a.isDefault).length, 1);

  const changes = await Promise.all(full.map((a, n) => (n % 2 ? client.patch(`/addresses/${a.id}`, { isDefault: true }) : client.delete(`/addresses/${a.id}`))));
  assert.ok(changes.every((r) => r.status === 200));
  const left = await list(client);
  assert.equal(left.length, MAX_ADDRESSES / 2);
  assert.equal(left.filter((a) => a.isDefault).length, 1);

  // Another customer's limit is their own.
  await save((await newCustomer()).client);
  // The database refuses a second default, and removes addresses with their owner.
  await assert.rejects(sql`UPDATE addresses SET is_default = true WHERE user_id = ${id}`.execute(h.db), /addresses_one_default/);
  await h.db.deleteFrom('users').where('id', '=', id).execute();
  assert.deepEqual(await h.db.selectFrom('addresses').select('id').where('user_id', '=', id).execute(), []);
});

test('saving an address does not wait for, or hold up, the same customer\'s cart', async () => {
  const { id, client } = await newCustomer();
  await h.db.transaction().execute(async (tx) => {
    await sql`INSERT INTO carts (user_id) VALUES (${id})`.execute(tx); // Refers to the user, as every cart does.
    const result = await Promise.race([save(client), new Promise((resolve) => setTimeout(resolve, 3000, 'waited').unref())]);
    assert.notEqual(result, 'waited');
  });
});
