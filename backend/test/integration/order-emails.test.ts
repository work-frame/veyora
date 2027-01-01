import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { after, beforeEach, test } from 'node:test';
import { sql } from 'kysely';
import { pino } from 'pino';
import type { Database } from '../../src/db/pool.ts';
import { runTransaction } from '../../src/db/transaction.ts';
import { Background } from '../../src/lib/background.ts';
import { createSmtpMailer, type Mailer, type MailMessage } from '../../src/mail/mailer.ts';
import { createOrderEmailSender, RETRY_AFTER } from '../../src/modules/orders/order-email-sender.ts';
import { queueOrderLink, queueOrderReceived } from '../../src/modules/orders/order-emails.ts';
import { requestGuestCancellation } from '../../src/modules/orders/guest-orders.service.ts';
import { placeOrder } from '../../src/modules/orders/order-stock.ts';
import { expireOverdueOrders } from '../../src/modules/orders/orders.service.ts';
import { silentLogger, testEnv } from '../helpers.ts';
import { setUpShop, TEST_METHODS } from './checkout-fixtures.ts';
import { startFakeSmtp } from './fake-smtp.ts';
import { asApiRole, createHarness } from './harness.ts';
import { apply, makeOverdue, newOrder } from './order-fixtures.ts';

const h = await createHarness('order_emails', { paymentMethods: TEST_METHODS });
after(() => h.close());
const { variant, customer, contact, buy, fill, quote, request, send } = await setUpShop(h);
const item = await variant(900);
beforeEach(async () => {
  await h.background.idle();
  await h.resetLimits();
  // Each test starts with nothing due.
  await sql`UPDATE order_emails SET status = 'skipped', finished_at = now() WHERE status = 'due'`.execute(h.db);
});

/** A guest order with its first email due. Nothing sends it until a test does. */
const placeDue = async (inTransaction: (tx: Database, id: string) => Promise<unknown> = async () => {}): Promise<string> => {
  const order = await newOrder(h.db, [[item.id, 1]]);
  return runTransaction(h.db, async (tx) => {
    const id = await placeOrder(tx, order);
    await queueOrderReceived(tx, id);
    await inTransaction(tx, id);
    return id;
  });
};
function worker(mail: Mailer['send'], logger = silentLogger) {
  const background = new Background(silentLogger);
  return { background, ...createOrderEmailSender({ db: h.db, mailer: { send: mail }, background, publicOrigin: testEnv.PUBLIC_ORIGIN, logger, reviewMode: false }) };
}
const emailsOf = (orderId: string) => h.db.selectFrom('order_emails').selectAll().where('order_id', '=', orderId).orderBy('created_at').execute();
const states = async (orderId: string) => (await emailsOf(orderId)).map((e) => `${e.kind} ${e.status} ${e.attempts}`);
/** As if the waiting time had passed. */
const makeDue = (orderId: string) => sql`UPDATE order_emails SET next_attempt_at = now() - interval '1 second' WHERE order_id = ${orderId} AND status = 'due'`.execute(h.db);
const smtpError = (code: string, responseCode?: number) => Object.assign(new Error('550 rejected guest@example.test'), { code, responseCode });
const tokenIn = (m: MailMessage | undefined) => /#token=([\w-]{43})/.exec(m?.text ?? '')?.[1] ?? '';
const opens = async (token: string) => (await h.client().post('/orders/access', { token })).status;

test('placing and cancelling send one email each, with the facts and without personal details', async () => {
  const guest = h.client();
  const order = await buy(guest, { [item.id]: 2 }, { contact: { ...contact, email: 'facts@example.test' } });
  await h.background.idle();
  const mail = h.outbox.filter((m) => m.to === 'facts@example.test');
  assert.equal(mail.length, 1);
  const text = mail[0]?.text ?? '';
  assert.equal(mail[0]?.subject, `We received your order ${order.orderNumber}`);
  for (const fact of [order.orderNumber, `2 x ${order.items[0]?.nameSnapshot}: ₦2,000`, 'Subtotal: ₦2,000', '₦1,234', 'Total: ₦3,234', 'not paid yet', '(Nigerian time)', '2 to 5 working days', 'not a guarantee', `${testEnv.PUBLIC_ORIGIN}/order.html#token=`]) {
    assert.ok(text.includes(fact), `${fact}\n${text}`);
  }
  for (const secret of ['Ada', 'Allen Avenue', 'Ikeja', 'Near the bank', 'Call first', '0803', order.delivery.areaName, 'VAT']) assert.ok(!text.includes(secret), secret);

  // A customer signs in instead of getting a secret link.
  const { client, email } = await customer();
  const own = await buy(client, { [item.id]: 1 }, { contact, paymentMethodId: 'test_on_delivery' });
  await client.post(`/orders/${own.id}/cancel`, { confirm: true });
  await client.post(`/orders/${own.id}/cancel`, { confirm: true });
  await h.background.idle();
  const theirs = h.outbox.filter((m) => m.to === email);
  assert.deepEqual(theirs.map((m) => m.subject), [`We received your order ${own.orderNumber}`, `Your order ${own.orderNumber} was cancelled`]);
  assert.match(theirs[0]?.text ?? '', /You pay ₦2,234 on delivery, once we have accepted your order/);
  assert.match(theirs[1]?.text ?? '', /cancelled at your request/);
  for (const m of theirs) assert.ok(m.text.includes(`/order.html?id=${own.id}`) && !m.text.includes('#token='));
  assert.deepEqual(await states(own.id), ['order_received sent 1', 'order_cancelled sent 1']);
});

test('in review mode the email that is really sent says that the order is fictional', async () => {
  const sent: MailMessage[] = [];
  const background = new Background(silentLogger);
  const { sendDue } = createOrderEmailSender({ db: h.db, mailer: { send: async (m) => void sent.push(m) }, background, publicOrigin: testEnv.PUBLIC_ORIGIN, logger: silentLogger, reviewMode: true });
  const id = await placeDue();
  assert.equal(await sendDue(), 1);
  assert.match(sent[0]?.subject ?? '', /^Demo order .+ received$/);
  assert.match(sent[0]?.text ?? '', /^This is a demo order\. It is fictional: no payment will be collected and nothing will be delivered\./);
  assert.doesNotMatch(sent[0]?.text ?? '', /You pay|not paid yet|working days/);
  assert.equal(await opens(tokenIn(sent[0])), 200, 'its link works');
  assert.deepEqual(await states(id), ['order_received sent 1']);
});

test('no email leaves before the order is saved, and none at all if it is not', async () => {
  const sent: MailMessage[] = [];
  const { sendDue } = worker(async (m) => void sent.push(m));
  await assert.rejects(placeDue(async () => {
    assert.equal(await sendDue(), 0, 'not visible to a worker yet');
    throw new Error('undone');
  }), /undone/);
  assert.equal(await sendDue(), 0);
  assert.equal(sent.length, 0);

  // Refused and failed requests through the API.
  const guest = h.client();
  await fill(guest, { [item.id]: 1 });
  const before = h.outbox.length;
  await send(guest, request('0'.repeat(64)));
  await sql`CREATE FUNCTION fail_empty() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'simulated failure'; END $$`.execute(h.db);
  await sql`CREATE TRIGGER zz_fail AFTER DELETE ON cart_items FOR EACH ROW EXECUTE FUNCTION fail_empty()`.execute(h.db);
  assert.equal((await send(guest, request((await quote(guest)).quoteId))).status, 500);
  await sql`DROP TRIGGER zz_fail ON cart_items`.execute(h.db);
  await h.background.idle();
  assert.equal(h.outbox.length, before);
  // And if saving the email fails, so does the order.
  await sql`CREATE TRIGGER zz_fail AFTER INSERT ON order_emails FOR EACH ROW EXECUTE FUNCTION fail_empty()`.execute(h.db);
  const orders = async () => (await sql<{ n: number }>`SELECT count(*) AS n FROM orders`.execute(h.db)).rows[0]?.n;
  const count = await orders();
  assert.equal((await send(guest, request((await quote(guest)).quoteId))).status, 500);
  await sql`DROP TRIGGER zz_fail ON order_emails`.execute(h.db);
  assert.equal(await orders(), count);
});

test('a temporary failure is tried again later and later, then given up', async () => {
  const id = await placeDue();
  let log = '';
  const logger = pino({ level: 'trace' }, new Writable({ write: (chunk, _e, done) => { log += chunk; done(); } }));
  const { sendDue } = worker(async () => { throw smtpError('EMESSAGE', 451); }, logger);
  for (const [i, seconds] of RETRY_AFTER.entries()) {
    assert.equal(await sendDue(), 1);
    assert.equal(await sendDue(), 0, 'not again at once');
    const [email] = await emailsOf(id);
    assert.deepEqual([email?.status, email?.attempts, email?.last_error], ['due', i + 1, 'EMESSAGE 451']);
    const wait = ((email?.next_attempt_at.getTime() ?? 0) - Date.now()) / 1000;
    assert.ok(Math.abs(wait - seconds) < 5, `attempt ${i + 1} waits ${wait}`);
    await makeDue(id);
  }
  assert.equal(await sendDue(), 1);
  await makeDue(id);
  assert.equal(await sendDue(), 0, 'never again');
  assert.deepEqual(await states(id), [`order_received failed ${RETRY_AFTER.length + 1}`]);
  assert.match(log, /Gave up on an order email/);
  assert.ok(!log.includes('example.test') && !log.includes('rejected'), 'neither the address nor the server\'s text is logged');
  assert.equal((await h.db.selectFrom('orders').select('status').where('id', '=', id).executeTakeFirstOrThrow()).status, 'pending', 'the order is unaffected');
});

test('after a failure the next attempt succeeds, with a new link that works', async () => {
  const id = await placeDue();
  const tried: MailMessage[] = [];
  let fails = true;
  const { sendDue } = worker(async (m) => { tried.push(m); if (fails) throw smtpError('ECONNECTION'); });
  await sendDue();
  fails = false;
  await makeDue(id);
  await sendDue();
  assert.deepEqual(await states(id), ['order_received sent 2']);
  assert.equal(tried.length, 2);
  assert.notEqual(tokenIn(tried[0]), tokenIn(tried[1]));
  assert.equal(await opens(tokenIn(tried[1])), 200);
});

test('what cannot succeed is not tried again; a refused login is', async () => {
  const cases: [string, number | undefined, string][] = [
    ['EENVELOPE', 550, 'failed'], ['EMESSAGE', 554, 'failed'], ['EENVELOPE', 450, 'due'], ['EAUTH', 535, 'due'], ['ETIMEDOUT', undefined, 'due'],
  ];
  for (const [code, response, expected] of cases) {
    const id = await placeDue();
    await worker(async () => { throw smtpError(code, response); }).sendDue();
    assert.deepEqual(await states(id), [`order_received ${expected} 1`], `${code} ${response}`);
    await sql`UPDATE order_emails SET status = 'skipped', finished_at = now() WHERE status = 'due'`.execute(h.db);
  }
});

test('the real mailer against a mail server that refuses, delays and accepts', async (t) => {
  const answers = [{ rcpt: '550 no such user' }, { data: '451 try later' }, 'accept'] as const;
  const smtp = await startFakeSmtp((n) => answers[n - 1] ?? 'accept');
  t.after(() => smtp.close());
  const mailer = createSmtpMailer({ SMTP_URL: smtp.url, MAIL_FROM: 'Veyora <no-reply@example.test>', NODE_ENV: 'test' });
  const { sendDue } = worker((m) => mailer.send(m));
  const [refused, delayed] = [await placeDue(), await placeDue()];
  await sendDue();
  assert.deepEqual([await states(refused), await states(delayed)], [['order_received failed 1'], ['order_received due 1']]);
  assert.deepEqual([(await emailsOf(refused))[0]?.last_error, (await emailsOf(delayed))[0]?.last_error], ['EENVELOPE 550', 'EMESSAGE 451']);
  await makeDue(delayed);
  await sendDue();
  assert.deepEqual(await states(delayed), ['order_received sent 2']);
  assert.equal(smtp.received.length, 1);
});

test('many workers send each email once', async () => {
  const ids = await Promise.all(Array.from({ length: 12 }, () => placeDue()));
  const sent: string[] = [];
  const workers = Array.from({ length: 6 }, () => worker(async (m) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    sent.push(m.subject);
  }));
  const counts = await Promise.all(workers.map((w) => w.sendDue()));
  assert.equal(counts.reduce((a, b) => a + b, 0), 12);
  assert.ok(counts.filter((n) => n > 0).length > 1, 'they really worked at the same time');
  assert.equal(sent.length, 12);
  assert.equal(new Set(sent).size, 12);
  for (const id of ids) assert.deepEqual(await states(id), ['order_received sent 1']);
});

test('an email left behind by a dead worker is taken over, and the dead one cannot undo that', async () => {
  const id = await placeDue();
  let finishLate = (_error: Error) => {};
  const slow = worker(() => new Promise<void>((_resolve, reject) => { finishLate = reject; }));
  const stuck = slow.sendDue();
  while ((await emailsOf(id))[0]?.attempts !== 1) await new Promise((resolve) => setTimeout(resolve, 10));
  const sent: MailMessage[] = [];
  const other = worker(async (m) => void sent.push(m));
  assert.equal(await other.sendDue(), 0, 'not while the first may still be working');
  const [email] = await emailsOf(id);
  assert.ok((email?.next_attempt_at.getTime() ?? 0) - Date.now() > 4 * 60_000);
  await makeDue(id);
  assert.equal(await other.sendDue(), 1);
  finishLate(new Error('late'));
  await stuck;
  assert.deepEqual(await states(id), ['order_received sent 2']);
  assert.equal((await emailsOf(id))[0]?.last_error, null, 'the late result is ignored');
  assert.equal(sent.length, 1);

  // Dying during the very last attempt does not make it endless.
  const last = await placeDue();
  await sql`UPDATE order_emails SET attempts = ${RETRY_AFTER.length + 1} WHERE order_id = ${last}`.execute(h.db);
  assert.equal(await other.sendDue(), 1);
  assert.equal(sent.length, 1);
  assert.deepEqual(await states(last), [`order_received failed ${RETRY_AFTER.length + 2}`]);
});

test('an email that is no longer true is not sent', async () => {
  const sent: MailMessage[] = [];
  const { sendDue } = worker(async (m) => void sent.push(m));
  const subjects = () => sent.splice(0).map((m) => m.subject.replace(/VYR\S+/, 'X'));

  const cancelled = await placeDue();
  await apply(h.db, cancelled, 'cancelledByAdministrator');
  await sendDue();
  assert.deepEqual([subjects(), await states(cancelled)], [['Your order X was cancelled'], ['order_received skipped 1', 'order_cancelled sent 1']]);

  const overdue = await placeDue();
  await makeOverdue(h.db, overdue);
  await sendDue();
  assert.deepEqual([subjects(), await states(overdue)], [[], ['order_received skipped 1']], 'no "pay by" after the deadline');

  // Expired, then paid late and reinstated before the email left (Phase 6).
  const reinstated = await placeDue();
  await apply(h.db, reinstated, 'expired');
  await apply(h.db, reinstated, 'reinstated');
  await sendDue();
  assert.deepEqual([subjects(), await states(reinstated)], [['We received your order X'], ['order_received sent 1', 'order_cancelled skipped 1']]);

  // Links to cancel: paid meanwhile, asked for too long ago, or asked for again.
  const received = async () => { const id = await placeDue(); await sendDue(); sent.length = 0; return id; };
  const paid = await received();
  await requestGuestCancellation(h.db, paid);
  await apply(h.db, paid, 'paid');
  const old = await received();
  await requestGuestCancellation(h.db, old);
  await sql`UPDATE order_emails SET created_at = now() - interval '31 minutes' WHERE order_id = ${old} AND kind = 'cancel_link'`.execute(h.db);
  const twice = await received();
  await requestGuestCancellation(h.db, twice);
  await requestGuestCancellation(h.db, twice);
  await queueOrderLink(h.db, twice);
  await queueOrderLink(h.db, twice);
  sent.length = 0;
  await sendDue();
  assert.deepEqual(subjects().sort(), ['Confirm that you want to cancel order X', 'Your link to order X']);
  assert.deepEqual([(await states(paid)).sort(), (await states(old)).sort()], Array(2).fill(['cancel_link skipped 1', 'order_received sent 1']));
  assert.deepEqual((await states(twice)).slice(1), ['cancel_link skipped 0', 'cancel_link sent 1', 'order_link sent 1']);
  const { rows } = await sql`SELECT 1 FROM order_access WHERE kind = 'cancel_link' AND order_id IN (${paid}, ${old})`.execute(h.db);
  assert.deepEqual(rows, [], 'and no link was made');
});

test('orders that expire while their emails are being sent', async () => {
  const ids = await Promise.all(Array.from({ length: 10 }, () => placeDue()));
  const sent: MailMessage[] = [];
  const workers = Array.from({ length: 3 }, () => worker(async (m) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    sent.push(m);
  }));
  const expireAll = async () => {
    for (const id of ids) { await makeOverdue(h.db, id); await expireOverdueOrders(h.db, silentLogger); }
  };
  await Promise.all([expireAll(), ...workers.map((w) => w.sendDue())]);
  await expireOverdueOrders(h.db, silentLogger);
  await workers[0]?.sendDue();
  for (const id of ids) {
    const [received, cancelled] = await states(id);
    assert.ok(received === 'order_received sent 1' || received === 'order_received skipped 1', received);
    assert.equal(cancelled, 'order_cancelled sent 1');
  }
  const orders = await h.db.selectFrom('orders').select('order_number').where('id', 'in', ids).execute();
  for (const { order_number } of orders) {
    const cancelled = sent.filter((m) => m.subject === `Your order ${order_number} was cancelled`);
    assert.equal(cancelled.length, 1);
    assert.match(cancelled[0]?.text ?? '', /not paid in time/);
  }
});

test('a stopping worker finishes the current email and leaves the rest', async () => {
  const ids = [await placeDue(), await placeDue(), await placeDue()];
  let sent = 0;
  const w = worker(async () => {
    w.background.isStopping = true;
    await new Promise((resolve) => setTimeout(resolve, 50));
    sent += 1;
  });
  w.sendSoon();
  await w.background.idle();
  assert.equal(sent, 1);
  const all = (await Promise.all(ids.map(states))).flat().sort();
  assert.deepEqual(all, ['order_received due 0', 'order_received due 0', 'order_received sent 1']);
});

test('the database refuses inconsistent emails and links', async () => {
  const [id, other] = [await placeDue(), await placeDue()];
  const event = (await h.db.selectFrom('order_events').select('id').where('order_id', '=', id).executeTakeFirstOrThrow()).id;
  const refuses = (what: string, statement: ReturnType<typeof sql>, expected: RegExp) => assert.rejects(statement.execute(h.db), expected, what);
  await refuses('two emails for one event', sql`INSERT INTO order_emails (order_id, kind, event_id) VALUES (${id}, 'order_received', ${event})`, /order_emails_event_key/);
  await sql`DELETE FROM order_emails WHERE order_id = ${id}`.execute(h.db);
  await refuses('another order\'s event', sql`INSERT INTO order_emails (order_id, kind, event_id) VALUES (${other}, 'order_received', ${event})`, /event_fkey/);
  await refuses('an email without its event', sql`INSERT INTO order_emails (order_id, kind) VALUES (${id}, 'order_cancelled')`, /caused_by_event/);
  await refuses('sent without trying', sql`INSERT INTO order_emails (order_id, kind, event_id, status, finished_at) VALUES (${id}, 'order_received', ${event}, 'sent', now())`, /sent_by_attempt/);
  await refuses('a token instead of a hash', sql`INSERT INTO order_access (order_id, kind, token_hash, expires_at) VALUES (${id}, 'view_link', 'token', now() + interval '1 day')`, /token_hash/);
  await sql`INSERT INTO order_access (order_id, kind, token_hash, expires_at) VALUES (${id}, 'cancel_link', sha256('x'), now() + interval '1 day')`.execute(h.db);
  await refuses('a cancellation link turned into a view link', sql`UPDATE order_access SET kind = 'view_link' WHERE order_id = ${id}`, /append-only/);
  await refuses('a longer life', sql`UPDATE order_access SET expires_at = expires_at + interval '1 year' WHERE order_id = ${id}`, /append-only/);
});

/** The real server, as a process of its own. */
function startServer(smtpUrl: string, settings: Record<string, string> = {}): { process: ChildProcess; output: () => string; stopped: Promise<number | null> } {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../src/server.ts', import.meta.url))], {
    env: {
      PATH: process.env.PATH, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(20_000 + Math.floor(Math.random() * 20_000)), LOG_LEVEL: 'info', TRUST_PROXY_HOPS: '0',
      DATABASE_URL: asApiRole(h.databaseUrl), DATABASE_POOL_MAX: '4', PUBLIC_ORIGIN: testEnv.PUBLIC_ORIGIN, SMTP_URL: smtpUrl, MAIL_FROM: 'Veyora <no-reply@example.test>', UPLOAD_DIR: testEnv.UPLOAD_DIR, ...settings,
    },
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', (chunk) => (output += chunk));
  return { process: child, output: () => output, stopped: new Promise((resolve) => child.once('exit', resolve)) };
}
async function until(what: string, condition: () => boolean | Promise<boolean>, output: () => string): Promise<void> {
  for (let i = 0; i < 800; i += 1) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`Never happened: ${what}\n${output()}`);
}

test('a killed server\'s email is sent by the next one', async (t) => {
  const id = await placeDue();
  const smtp = await startFakeSmtp((n) => (n === 1 ? 'hang' : 'accept'));
  t.after(() => smtp.close());
  const first = startServer(smtp.url);
  t.after(() => first.process.kill('SIGKILL'));
  await until('sending', () => smtp.attempts === 1, first.output);
  first.process.kill('SIGKILL');
  await first.stopped;
  assert.deepEqual(await states(id), ['order_received due 1'], 'not lost');
  await makeDue(id);
  const second = startServer(smtp.url);
  t.after(() => second.process.kill('SIGKILL'));
  await until('sent', async () => (await states(id))[0] === 'order_received sent 2', second.output);
  second.process.kill('SIGTERM');
  assert.equal(await second.stopped, 0);
  assert.equal(smtp.received.length, 1);
});

test('an email that waited is worded by the real server as its shop requires', async (t) => {
  for (const [settings, wording] of [[{ SHOP_ENVIRONMENT: 'staging', REVIEW_MODE: 'true' }, /This is a demo order\. It is fictional/], [{ SHOP_ENVIRONMENT: 'production', REVIEW_MODE: 'false' }, /not paid yet/]] as const) {
    const id = await placeDue();
    const smtp = await startFakeSmtp(() => 'accept');
    t.after(() => smtp.close());
    const server = startServer(smtp.url, settings);
    t.after(() => server.process.kill('SIGKILL'));
    await until('sent', async () => (await states(id))[0] === 'order_received sent 1', server.output);
    server.process.kill('SIGTERM');
    assert.equal(await server.stopped, 0);
    const [raw = ''] = smtp.received;
    const encoded = /base64/i.test(raw) ? Buffer.from(raw.slice(raw.indexOf('\n\n')), 'base64').toString() : raw.replace(/=\n/g, '');
    assert.match(encoded, wording);
  }
});

test('a stopped server finishes the email it is sending before it exits', async (t) => {
  const ids = [await placeDue(), await placeDue()];
  const smtp = await startFakeSmtp(() => ({ delayMs: 1_000 }));
  t.after(() => smtp.close());
  const server = startServer(smtp.url);
  t.after(() => server.process.kill('SIGKILL'));
  await until('sending', () => smtp.attempts === 1, server.output);
  server.process.kill('SIGTERM');
  assert.equal(await server.stopped, 0, server.output());
  assert.equal(smtp.received.length, 1);
  assert.deepEqual((await Promise.all(ids.map(states))).flat().sort(), ['order_received due 0', 'order_received sent 1']);
  assert.match(server.output(), /Shutdown complete/);
});
