import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApiServer } from './api.mjs';

const seedPath = fileURLToPath(new URL('./db.seed.json', import.meta.url));
let temporaryDirectory;
let databasePath;
let server;
let apiUrl;
let adminToken;

beforeEach(async () => {
  temporaryDirectory = mkdtempSync(join(tmpdir(), 'vigado-api-'));
  databasePath = join(temporaryDirectory, 'db.json');
  copyFileSync(seedPath, databasePath);
  server = createApiServer({ databasePath });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  apiUrl = `http://127.0.0.1:${server.address().port}/api`;
  adminToken = null;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  rmSync(temporaryDirectory, { recursive: true, force: true });
});

async function getJson(path) {
  const response = await apiRequest(path);
  return { response, body: await response.json() };
}

async function postJson(path, body) {
  const response = await apiRequest(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { response, body: await response.json() };
}

async function apiRequest(path, options = {}) {
  const headers = { ...options.headers };
  if (path.startsWith('/admin')) {
    if (!adminToken) {
      const login = await fetch(`${apiUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@vigado.hu', password: 'admin123' }),
      });
      assert.equal(login.status, 200);
      adminToken = (await login.json()).token;
    }
    headers.Authorization = `Bearer ${adminToken}`;
  }
  return fetch(`${apiUrl}${path}`, { ...options, headers });
}

async function login(email, password) {
  return fetch(`${apiUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
}

async function findFreeSeat(label) {
  const { body } = await getJson('/screenings/1/seats');
  return body.seats.find((seat) => seat.label === label);
}

const customer = {
  customerName: 'Teszt Elek',
  customerEmail: 'teszt@example.com',
};

test('lists active programs and the complete seat map with prices and statuses', async () => {
  const { response, body: screenings } = await getJson('/screenings');
  assert.equal(response.status, 200);
  assert.equal(screenings.length, 5);
  assert.equal(screenings[0].title, 'A nagy utazás');

  const { body: seatMap } = await getJson('/screenings/1/seats');
  assert.equal(seatMap.seats.length, 60);
  assert.equal(seatMap.seats.find((seat) => seat.label === 'A3').status, 'reserved');
  assert.equal(seatMap.seats.find((seat) => seat.label === 'A4').status, 'sold');
  assert.equal(seatMap.seats.find((seat) => seat.label === 'A5').status, 'blocked');
  assert.ok(seatMap.seats.find((seat) => seat.label === 'D1').price > 0);
});

test('reserves free seats and rejects a second booking of the same seat', async () => {
  const seat = await findFreeSeat('A6');
  const booking = {
    screeningId: 1,
    seatIds: [seat.id],
    ...customer,
  };

  const first = await postJson('/reservations', booking);
  assert.equal(first.response.status, 201);
  assert.match(first.body.reservation.reservationCode, /^FOG-\d{4}-\d+$/);
  assert.equal(first.body.seats[0].label, 'A6');
  const savedDatabase = JSON.parse(readFileSync(databasePath, 'utf8'));
  assert.equal(savedDatabase.seats.find((item) => item.id === seat.id).status, 'reserved');

  const second = await postJson('/reservations', booking);
  assert.equal(second.response.status, 409);
  assert.match(second.body.error, /már nem szabad/);
});

test('requires Stripe configuration and does not reserve seats when checkout is unavailable', async () => {
  const previousSecret = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  try {
    const seat = await findFreeSeat('A6');
    const { response, body } = await postJson('/purchases', {
      screeningId: 1,
      seatIds: [seat.id],
      ...customer,
    });

    assert.equal(response.status, 503);
    assert.match(body.error, /Stripe/);
    assert.equal((await findFreeSeat('A6')).status, 'free');
  } finally {
    if (previousSecret === undefined) {
      delete process.env.STRIPE_SECRET_KEY;
    } else {
      process.env.STRIPE_SECRET_KEY = previousSecret;
    }
  }
});

test('rejects invalid customer details and duplicate seat IDs', async () => {
  const seat = await findFreeSeat('A6');
  const { response, body } = await postJson('/reservations', {
    screeningId: 1,
    seatIds: [seat.id, seat.id],
    customerName: '',
    customerEmail: 'invalid',
  });

  assert.equal(response.status, 400);
  assert.ok(body.error);

  const duplicateSeats = await postJson('/reservations', {
    screeningId: 1,
    seatIds: [seat.id, seat.id],
    ...customer,
  });
  assert.equal(duplicateSeats.response.status, 400);

  const invalidBody = await postJson('/reservations', null);
  assert.equal(invalidBody.response.status, 400);
});

test('requires a valid staff token and enforces admin and cashier roles', async () => {
  const unauthenticated = await fetch(`${apiUrl}/admin`);
  assert.equal(unauthenticated.status, 401);

  const invalidLogin = await login('admin@vigado.hu', 'wrong-password');
  assert.equal(invalidLogin.status, 401);
  const visitorLogin = await login('lajos@example.com', 'latogato123');
  assert.equal(visitorLogin.status, 401);

  const cashierLogin = await login('penztaros@vigado.hu', 'penztar123');
  assert.equal(cashierLogin.status, 200);
  const { token: cashierToken } = await cashierLogin.json();
  const forbiddenAdmin = await fetch(`${apiUrl}/admin`, {
    headers: { Authorization: `Bearer ${cashierToken}` },
  });
  assert.equal(forbiddenAdmin.status, 403);
  const cashierPage = await fetch(`${apiUrl}/cashier`, {
    headers: { Authorization: `Bearer ${cashierToken}` },
  });
  assert.equal(cashierPage.status, 200);
  const adminLogin = await login('admin@vigado.hu', 'admin123');
  const { token: adminToken } = await adminLogin.json();
  const deactivateAdmin = await fetch(`${apiUrl}/admin/users/1`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      name: 'Admin Aladár',
      email: 'admin@vigado.hu',
      role: 'admin',
      active: false,
    }),
  });
  assert.equal(deactivateAdmin.status, 200);
  const inactiveToken = await fetch(`${apiUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(inactiveToken.status, 401);

  const saved = JSON.parse(readFileSync(databasePath, 'utf8'));
  assert.match(saved.users.find((user) => user.role === 'cashier').password, /^scrypt\$/);
});

test('cashier can reserve, sell, and issue tickets from a reservation exactly once', async () => {
  const cashierLogin = await login('penztaros@vigado.hu', 'penztar123');
  const { token } = await cashierLogin.json();
  const cashierRequest = (path, body) =>
    fetch(`${apiUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });

  const reservedSeat = await findFreeSeat('A6');
  const reservationResponse = await cashierRequest('/cashier/reservations', {
    screeningId: 1,
    seatIds: [reservedSeat.id],
    customerName: 'Pénztári Vendég',
  });
  assert.equal(reservationResponse.status, 201);
  const { reservation } = await reservationResponse.json();
  assert.equal(reservation.channel, 'cashier');
  assert.equal(reservation.userId, 2);
  const lookup = await fetch(
    `${apiUrl}/cashier/reservations?code=${encodeURIComponent(reservation.reservationCode)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  assert.equal(lookup.status, 200);
  const foundReservation = await lookup.json();
  assert.equal(foundReservation.seats[0].price, reservedSeat.price);

  const duplicateOnlineBooking = await postJson('/reservations', {
    screeningId: 1,
    seatIds: [reservedSeat.id],
    ...customer,
  });
  assert.equal(duplicateOnlineBooking.response.status, 409);

  const soldSeat = await findFreeSeat('A7');
  const saleResponse = await cashierRequest('/cashier/sales', {
    screeningId: 1,
    seatIds: [soldSeat.id],
    customerName: 'Pénztári Vendég',
    paymentMethod: 'cash',
  });
  assert.equal(saleResponse.status, 201);
  const sale = await saleResponse.json();
  assert.equal(sale.order.channel, 'cashier');
  assert.equal(sale.payment.status, 'success');
  assert.equal(sale.tickets.length, 1);
  assert.equal(sale.tickets[0].price, soldSeat.price);

  const issueResponse = await cashierRequest(`/cashier/reservations/${reservation.id}/issue`, {
    paymentMethod: 'card',
  });
  assert.equal(issueResponse.status, 201);
  const issued = await issueResponse.json();
  assert.equal(issued.tickets.length, 1);

  const duplicateIssue = await cashierRequest(`/cashier/reservations/${reservation.id}/issue`, {
    paymentMethod: 'card',
  });
  assert.equal(duplicateIssue.status, 404);

  const { body: overview } = await getJson('/admin');
  assert.ok(overview.sales.some((order) => order.channel === 'cashier'));
  assert.equal(
    overview.reservations.find((item) => item.id === reservation.id).status,
    'converted',
  );
});

test('online and cashier requests cannot reserve the same seat concurrently', async () => {
  const seat = await findFreeSeat('A8');
  const cashierLogin = await login('penztaros@vigado.hu', 'penztar123');
  const { token } = await cashierLogin.json();
  const booking = {
    screeningId: 1,
    seatIds: [seat.id],
    customerName: 'Közös készlet teszt',
  };
  const requests = await Promise.all([
    postJson('/reservations', { ...booking, customerEmail: 'online@example.com' }),
    fetch(`${apiUrl}/cashier/reservations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(booking),
    }),
  ]);
  const statuses = [requests[0].response.status, requests[1].status].sort();
  assert.deepEqual(statuses, [201, 409]);
  assert.equal((await findFreeSeat('A8')).status, 'reserved');
});

test('Stripe webhook confirms payment once and releases seats when checkout is cancelled', async () => {
  const originalFetch = globalThis.fetch;
  const previousSecret = process.env.STRIPE_SECRET_KEY;
  const previousWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.STRIPE_SECRET_KEY = 'sk_test_local';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_local';
  const sessions = new Map();
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    if (url.hostname !== 'api.stripe.com') {
      return originalFetch(input, options);
    }
    if (options.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
      const parameters = new URLSearchParams(options.body);
      const session = {
        id: `cs_test_${parameters.get('metadata[orderId]')}`,
        url: 'https://checkout.stripe.com/test',
        status: 'open',
        payment_status: 'unpaid',
        currency: parameters.get('line_items[0][price_data][currency]'),
        amount_total: Number(parameters.get('line_items[0][price_data][unit_amount]')),
        metadata: { orderId: parameters.get('metadata[orderId]') },
      };
      sessions.set(session.id, session);
      return new Response(JSON.stringify(session), { status: 200 });
    }
    const sessionId = url.pathname.split('/')[4];
    const session = sessions.get(sessionId);
    if (options.method === 'POST' && url.pathname.endsWith('/expire')) {
      session.status = 'expired';
    }
    if (options.method === 'GET' || url.pathname.endsWith('/expire')) {
      return new Response(JSON.stringify(session), { status: session ? 200 : 404 });
    }
    return new Response(JSON.stringify({ error: { message: 'Unexpected Stripe request' } }), {
      status: 400,
    });
  };

  try {
    const paidSeat = await findFreeSeat('A6');
    const checkout = await postJson('/purchases', {
      screeningId: 1,
      seatIds: [paidSeat.id],
      ...customer,
    });
    assert.equal(checkout.response.status, 201);
    assert.equal((await findFreeSeat('A6')).status, 'reserved');
    const paidSession = sessions.get(checkout.body.sessionId);
    paidSession.payment_status = 'paid';
    paidSession.status = 'complete';
    paidSession.payment_intent = 'pi_test_paid';
    const sendWebhook = (type, session) => {
      const eventBody = JSON.stringify({ type, data: { object: session } });
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET)
        .update(`${timestamp}.${eventBody}`)
        .digest('hex');
      return fetch(`${apiUrl}/payments/stripe/webhook`, {
        method: 'POST',
        headers: { 'Stripe-Signature': `t=${timestamp},v1=${signature}` },
        body: eventBody,
      });
    };
    const invalidWebhook = await fetch(`${apiUrl}/payments/stripe/webhook`, {
      method: 'POST',
      headers: { 'Stripe-Signature': `t=${Math.floor(Date.now() / 1000)},v1=00` },
      body: JSON.stringify({
        type: 'checkout.session.completed',
        data: { object: paidSession },
      }),
    });
    assert.equal(invalidWebhook.status, 400);
    assert.equal((await findFreeSeat('A6')).status, 'reserved');

    const confirmed = await sendWebhook('checkout.session.completed', paidSession);
    assert.equal(confirmed.status, 200);
    const duplicated = await sendWebhook('checkout.session.completed', paidSession);
    assert.equal(duplicated.status, 200);
    const saved = JSON.parse(readFileSync(databasePath, 'utf8'));
    assert.equal(saved.tickets.filter((ticket) => ticket.orderId === checkout.body.orderId).length, 1);
    assert.equal((await findFreeSeat('A6')).status, 'sold');

    const cancelledSeat = await findFreeSeat('A7');
    const cancelledCheckout = await postJson('/purchases', {
      screeningId: 1,
      seatIds: [cancelledSeat.id],
      ...customer,
    });
    assert.equal(cancelledCheckout.response.status, 201);
    const cancelled = await apiRequest('/payments/stripe/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: cancelledCheckout.body.sessionId }),
    });
    assert.equal(cancelled.status, 200);
    assert.equal((await findFreeSeat('A7')).status, 'free');

    const failedSeat = await findFreeSeat('A8');
    const failedCheckout = await postJson('/purchases', {
      screeningId: 1,
      seatIds: [failedSeat.id],
      ...customer,
    });
    const failedSession = sessions.get(failedCheckout.body.sessionId);
    failedSession.status = 'complete';
    const failedWebhook = await sendWebhook('checkout.session.async_payment_failed', failedSession);
    assert.equal(failedWebhook.status, 200);
    assert.equal((await findFreeSeat('A8')).status, 'free');
  } finally {
    globalThis.fetch = originalFetch;
    if (previousSecret === undefined) {
      delete process.env.STRIPE_SECRET_KEY;
    } else {
      process.env.STRIPE_SECRET_KEY = previousSecret;
    }
    if (previousWebhookSecret === undefined) {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    } else {
      process.env.STRIPE_WEBHOOK_SECRET = previousWebhookSecret;
    }
  }
});

test('admin overview hides passwords and enriches reservations and sales', async () => {
  const { response, body } = await getJson('/admin');

  assert.equal(response.status, 200);
  assert.equal(body.screenings[0].basePrice, 1800);
  assert.ok(body.sectorPrices.some((price) => price.screeningId === 1 && price.amount === 2400));
  assert.equal(body.reservations[0].reservationCode, 'FOG-2026-0001');
  assert.deepEqual(body.reservations[0].seats, ['A3']);
  assert.equal(body.reservations[0].venueName, 'Kisújszállási Vigadó');
  assert.equal(body.sales[0].ticketCount, 1);
  assert.equal(body.sales[0].totalAmount, 1800);
  assert.ok(body.users.every((user) => !Object.hasOwn(user, 'password')));
});

test('applies seat, sector, then screening price overrides', async () => {
  const { body: seatMap } = await getJson('/screenings/1/seats');
  const a1 = seatMap.seats.find((seat) => seat.label === 'A1');

  const update = await apiRequest('/admin/screenings/1/prices', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      basePrice: 2000,
      sectorPrices: [{ sectorId: a1.sectorId, amount: 2500 }],
      seatPrices: [{ seatId: a1.id, amount: 3000 }],
    }),
  });
  assert.equal(update.status, 200);

  const { body: updatedMap } = await getJson('/screenings/1/seats');
  assert.equal(updatedMap.seats.find((seat) => seat.label === 'A1').price, 3000);
  assert.equal(updatedMap.seats.find((seat) => seat.label === 'A2').price, 2500);

  const clearOverrides = await apiRequest('/admin/screenings/1/prices', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      basePrice: 2200,
      sectorPrices: [{ sectorId: a1.sectorId, amount: null }],
      seatPrices: [{ seatId: a1.id, amount: null }],
    }),
  });
  assert.equal(clearOverrides.status, 200);
  const { body: clearedMap } = await getJson('/screenings/1/seats');
  assert.equal(clearedMap.seats.find((seat) => seat.label === 'A1').price, 2200);
  assert.equal(clearedMap.seats.find((seat) => seat.label === 'A2').price, 2200);
});

test('creates a sector by reallocating overlapping rows and preserves split-sector prices', async () => {
  const priceUpdate = await apiRequest('/admin/screenings/3/prices', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      basePrice: 1800,
      sectorPrices: [{ sectorId: 4, amount: 2300 }],
      seatPrices: [],
    }),
  });
  assert.equal(priceUpdate.status, 200);

  const { response } = await postJson('/admin/sectors', {
    hallId: 2,
    name: 'Új szektor',
    rowFrom: 2,
    rowTo: 3,
    priceCategory: 'premium',
  });
  assert.equal(response.status, 201);

  const savedDatabase = JSON.parse(readFileSync(databasePath, 'utf8'));
  const hallSectors = savedDatabase.sectors
    .filter((sector) => sector.hallId === 2)
    .sort((left, right) => left.rowFrom - right.rowFrom);
  assert.deepEqual(
    hallSectors.map(({ name, rowFrom, rowTo }) => ({ name, rowFrom, rowTo })),
    [
      { name: 'Kamara', rowFrom: 1, rowTo: 1 },
      { name: 'Új szektor', rowFrom: 2, rowTo: 3 },
      { name: 'Kamara', rowFrom: 4, rowTo: 4 },
    ],
  );
  const remainingSector = hallSectors.find((sector) => sector.rowFrom === 4);
  assert.ok(
    savedDatabase.sectorPrices.some(
      (price) => price.sectorId === remainingSector.id && price.amount === 2300,
    ),
  );
});

test('blocked seats stay unavailable to bookings and can be reopened', async () => {
  const seat = await findFreeSeat('A6');
  const blocked = await apiRequest(`/admin/screenings/1/seats/${seat.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blocked: true }),
  });
  assert.equal(blocked.status, 200);
  assert.equal((await findFreeSeat('A6')).status, 'blocked');

  const booking = await postJson('/reservations', {
    screeningId: 1,
    seatIds: [seat.id],
    ...customer,
  });
  assert.equal(booking.response.status, 409);

  const unblock = await apiRequest(`/admin/screenings/1/seats/${seat.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blocked: false }),
  });
  assert.equal(unblock.status, 200);
  assert.equal((await findFreeSeat('A6')).status, 'free');

  const occupiedSeat = await apiRequest('/admin/screenings/1/seats/3', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blocked: true }),
  });
  assert.equal(occupiedSeat.status, 409);
});

test('creates venues, configured halls, screenings, and role-managed users', async () => {
  const venueResult = await postJson('/admin/venues', {
    name: 'Új Mozi',
    city: 'Szeged',
    address: 'Fő tér 1.',
  });
  assert.equal(venueResult.response.status, 201);

  const hallResult = await postJson('/admin/halls', {
    venueId: venueResult.body.id,
    name: 'Kisterem',
    rows: 2,
    seatsPerRow: 3,
  });
  assert.equal(hallResult.response.status, 201);

  const movieResult = await postJson('/admin/movies', {
    title: 'Új előadás',
    type: 'előadás',
    description: 'Leírás',
    durationMinutes: 75,
    posterUrl: 'data:image/png;base64,aGVsbG8=',
  });
  assert.equal(movieResult.response.status, 201);
  assert.equal(movieResult.body.posterUrl, 'data:image/png;base64,aGVsbG8=');

  const screeningResult = await postJson('/admin/screenings', {
    movieId: movieResult.body.id,
    hallId: hallResult.body.id,
    startsAt: '2027-01-10T18:00',
    basePrice: 2000,
  });
  assert.equal(screeningResult.response.status, 201);
  const seats = await getJson(`/screenings/${screeningResult.body.id}/seats`);
  assert.equal(seats.body.seats.length, 6);
  assert.ok(seats.body.seats.every((seat) => seat.price === 2000));

  const userResult = await postJson('/admin/users', {
    name: 'Új Pénztáros',
    email: 'uj@example.com',
    role: 'cashier',
    password: 'jelszo123',
  });
  assert.equal(userResult.response.status, 201);
  assert.equal(Object.hasOwn(userResult.body, 'password'), false);

  const changedUser = await apiRequest(`/admin/users/${userResult.body.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Új Pénztáros',
      email: 'uj@example.com',
      role: 'admin',
      active: false,
    }),
  });
  assert.equal(changedUser.status, 200);
  const { body: overview } = await getJson('/admin');
  const savedUser = overview.users.find((user) => user.id === userResult.body.id);
  assert.equal(savedUser.role, 'admin');
  assert.equal(savedUser.active, false);
});
