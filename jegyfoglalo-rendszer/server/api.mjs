import { createServer } from 'node:http';
import {
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDirectory = dirname(fileURLToPath(import.meta.url));
const environmentFilePath = join(serverDirectory, '..', '.env');
if (existsSync(environmentFilePath)) {
  process.loadEnvFile(environmentFilePath);
}
const defaultDatabasePath = process.env.DATABASE_PATH
  ? resolve(process.env.DATABASE_PATH)
  : join(serverDirectory, 'db.json');
const seedDatabasePath = join(serverDirectory, 'db.seed.json');
const configuredTokenSecret = process.env.AUTH_TOKEN_SECRET;
if (process.env.NODE_ENV === 'production' && (!configuredTokenSecret || configuredTokenSecret.length < 32)) {
  throw new Error('Production requires AUTH_TOKEN_SECRET with at least 32 characters.');
}
const tokenSecret = configuredTokenSecret ?? randomBytes(32);
const databaseVersions = new WeakMap();
const tokenLifetimeSeconds = 8 * 60 * 60;
const allowedOrigins = new Set([
  'http://localhost:4200',
  'http://127.0.0.1:4200',
  ...(process.env.FRONTEND_ORIGIN ? [process.env.FRONTEND_ORIGIN] : []),
]);

function readDatabase(databasePath) {
  if (!existsSync(databasePath)) {
    mkdirSync(dirname(databasePath), { recursive: true });
    writeFileSync(databasePath, readFileSync(seedDatabasePath, 'utf8'));
  }

  const database = JSON.parse(readFileSync(databasePath, 'utf8'));
  let changed = false;
  for (const user of database.users ?? []) {
    if (user.active === undefined) {
      user.active = true;
      changed = true;
    }
  }
  if (changed) {
    saveDatabase(databasePath, database);
  }
  return database;
}

function saveDatabase(databasePath, database) {
  const temporaryPath = `${databasePath}.${process.pid}.tmp`;
  writeFileSync(temporaryPath, `${JSON.stringify(database, null, 2)}\n`, 'utf8');
  renameSync(temporaryPath, databasePath);
  databaseVersions.set(database, (databaseVersions.get(database) ?? 0) + 1);
}

function nextId(items) {
  return Math.max(0, ...items.map((item) => Number(item.id) || 0)) + 1;
}

function nextCode(items, field, prefix) {
  const sequence = items.reduce((largest, item) => {
    const match = new RegExp(`^${prefix}-\\d{4}-(\\d+)$`).exec(item[field] ?? '');
    return match ? Math.max(largest, Number(match[1])) : largest;
  }, 0);

  return `${prefix}-${new Date().getFullYear()}-${String(sequence + 1).padStart(4, '0')}`;
}

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, storedPassword) {
  if (typeof storedPassword !== 'string') {
    return false;
  }
  if (!storedPassword.startsWith('scrypt$')) {
    const provided = Buffer.from(password);
    const stored = Buffer.from(storedPassword);
    return provided.length === stored.length && timingSafeEqual(provided, stored);
  }
  const [, salt, storedHash] = storedPassword.split('$');
  if (!salt || !storedHash) {
    return false;
  }
  const providedHash = scryptSync(password, salt, 64);
  const expectedHash = Buffer.from(storedHash, 'hex');
  return providedHash.length === expectedHash.length && timingSafeEqual(providedHash, expectedHash);
}

function createAccessToken(user) {
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      exp: Math.floor(Date.now() / 1000) + tokenLifetimeSeconds,
    }),
  ).toString('base64url');
  const signature = createHmac('sha256', tokenSecret).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}

function authenticateRequest(request, database) {
  const authorization = request.headers.authorization;
  const token = typeof authorization === 'string' ? /^Bearer (.+)$/.exec(authorization)?.[1] : '';
  if (!token) {
    fail('Bejelentkezés szükséges.', 401);
  }
  const [payload, signature, extra] = token.split('.');
  if (!payload || !signature || extra) {
    fail('A munkamenet érvénytelen vagy lejárt.', 401);
  }
  const expected = createHmac('sha256', tokenSecret).update(payload).digest();
  let received;
  try {
    received = Buffer.from(signature, 'base64url');
  } catch {
    fail('A munkamenet érvénytelen vagy lejárt.', 401);
  }
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    fail('A munkamenet érvénytelen vagy lejárt.', 401);
  }
  let claims;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    fail('A munkamenet érvénytelen vagy lejárt.', 401);
  }
  if (!Number.isInteger(claims.sub) || !Number.isInteger(claims.exp) || claims.exp <= Date.now() / 1000) {
    fail('A munkamenet érvénytelen vagy lejárt.', 401);
  }
  const user = database.users.find((item) => item.id === claims.sub && item.active);
  if (!user || !['admin', 'cashier'].includes(user.role)) {
    fail('A fiók nem aktív vagy nem jogosult belépésre.', 401);
  }
  return user;
}

function requireRole(user, roles) {
  if (!roles.includes(user.role)) {
    fail('Ehhez a művelethez nincs jogosultsága.', 403);
  }
}

function screeningDetails(database, screening) {
  const movie = database.movies.find((item) => item.id === screening.movieId);
  const hall = database.halls.find((item) => item.id === screening.hallId);
  const venue = hall && database.venues.find((item) => item.id === hall.venueId);

  if (!movie || !hall || !venue) {
    return null;
  }

  return {
    id: screening.id,
    startsAt: screening.startsAt,
    movieId: movie.id,
    title: movie.title,
    type: movie.type,
    description: movie.description,
    durationMinutes: movie.durationMinutes,
    posterUrl: movie.posterUrl,
    basePrice: screeningBasePrice(database, screening),
    venueId: venue.id,
    hallId: hall.id,
    venueName: venue.name,
    venueCity: venue.city,
    venueAddress: venue.address,
    hallName: hall.name,
  };
}

function screeningBasePrice(database, screening) {
  const defaultPrice =
    database.prices.find((item) => item.priceCategory === 'standard')?.amount ?? 0;
  return Number.isInteger(screening.basePrice) ? screening.basePrice : defaultPrice;
}

function seatLabel(row, number) {
  let label = '';
  let current = row;

  while (current > 0) {
    current -= 1;
    label = String.fromCharCode(65 + (current % 26)) + label;
    current = Math.floor(current / 26);
  }

  return `${label}${number}`;
}

function screeningSeats(database, screeningId) {
  const screening = database.screenings.find((item) => item.id === screeningId);
  const hall = screening && database.halls.find((item) => item.id === screening.hallId);

  if (!screening || !hall) {
    return [];
  }

  return database.seats
    .filter((seat) => seat.screeningId === screeningId)
    .map((seat) => {
      const sector = database.sectors.find((item) => item.id === seat.sectorId);
      const sectorPrice = database.sectorPrices?.find(
        (item) => item.screeningId === screeningId && item.sectorId === sector?.id,
      );
      const categoryPrice = database.prices.find(
        (item) => item.priceCategory === sector?.priceCategory,
      );

      return {
        id: seat.id,
        label: seatLabel(seat.row, seat.number),
        row: seat.row,
        number: seat.number,
        sectorId: sector?.id ?? seat.sectorId,
        sectorName: sector?.name ?? 'Szektor',
        priceCategory: sector?.priceCategory ?? 'standard',
        price:
          seat.price ??
          sectorPrice?.amount ??
          (Number.isInteger(screening.basePrice)
            ? screening.basePrice
            : (categoryPrice?.amount ?? screeningBasePrice(database, screening))) ??
          0,
        status: seat.status,
      };
    })
    .sort((left, right) => left.row - right.row || left.number - right.number);
}

function orderSeatDetails(database, order) {
  return screeningSeats(database, order.screeningId)
    .filter((seat) => order.seatIds.includes(seat.id))
    .map((seat) => ({
      ...seat,
      price: order.seatPrices?.find((item) => item.seatId === seat.id)?.amount ?? seat.price,
    }));
}

function completeSeatInventory(database) {
  let seatId = Math.max(0, ...database.seats.map((seat) => Number(seat.id) || 0)) + 1;
  let changed = false;

  for (const screening of database.screenings) {
    const hall = database.halls.find((item) => item.id === screening.hallId);
    if (!hall) {
      continue;
    }

    for (let row = 1; row <= hall.rows; row += 1) {
      const sector = database.sectors.find(
        (item) => item.hallId === hall.id && row >= item.rowFrom && row <= item.rowTo,
      );
      if (!sector) {
        continue;
      }

      for (let number = 1; number <= hall.seatsPerRow; number += 1) {
        const exists = database.seats.some(
          (seat) => seat.screeningId === screening.id && seat.row === row && seat.number === number,
        );
        if (!exists) {
          database.seats.push({
            id: seatId,
            screeningId: screening.id,
            sectorId: sector.id,
            row,
            number,
            status: 'free',
          });
          seatId += 1;
          changed = true;
        }
      }
    }
  }

  return changed;
}

function send(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > 5_500_000) {
      const error = new Error('A kérés túl nagy.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('A kérés törzse nem érvényes JSON.');
    error.status = 400;
    throw error;
  }
}

function validateBooking(database, body, { requireEmail = true } = {}) {
  const screening = database.screenings.find(
    (item) => item.id === Number(body.screeningId) && item.active,
  );
  if (!screening) {
    return { error: 'A kiválasztott előadás nem érhető el.', status: 404 };
  }

  if (
    typeof body.customerName !== 'string' ||
    !body.customerName.trim() ||
    body.customerName.trim().length > 100
  ) {
    return { error: 'Adja meg a nevét (legfeljebb 100 karakter).', status: 400 };
  }

  const email = typeof body.customerEmail === 'string' ? body.customerEmail.trim() : '';
  if (
    (requireEmail && !email) ||
    (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254))
  ) {
    return { error: 'Adjon meg érvényes e-mail-címet.', status: 400 };
  }

  if (
    !Array.isArray(body.seatIds) ||
    body.seatIds.length === 0 ||
    body.seatIds.some((id) => !Number.isInteger(Number(id))) ||
    new Set(body.seatIds.map(Number)).size !== body.seatIds.length
  ) {
    return { error: 'Válasszon legalább egy különböző ülőhelyet.', status: 400 };
  }

  const requestedIds = body.seatIds.map(Number);
  const seats = screeningSeats(database, screening.id);
  const selectedSeats = seats.filter((seat) => requestedIds.includes(seat.id));
  if (
    selectedSeats.length !== requestedIds.length ||
    selectedSeats.some((seat) => seat.status !== 'free')
  ) {
    return { error: 'Egy vagy több kiválasztott hely már nem szabad.', status: 409 };
  }

  const details = screeningDetails(database, screening);
  return {
    screening,
    details,
    selectedSeats,
    requestedIds,
    customerName: body.customerName.trim(),
    customerEmail: email || null,
  };
}

function markSeats(database, screeningId, seatIds, status) {
  for (const seat of database.seats) {
    if (seat.screeningId === screeningId && seatIds.includes(seat.id)) {
      seat.status = status;
    }
  }
}

function createReservation(database, booking, { channel = 'online', userId = null } = {}) {
  const reservation = {
    id: nextId(database.reservations),
    reservationCode: nextCode(database.reservations, 'reservationCode', 'FOG'),
    screeningId: booking.screening.id,
    seatIds: booking.requestedIds,
    userId,
    customerName: booking.customerName,
    customerEmail: booking.customerEmail,
    channel,
    status: 'active',
    seatPrices: booking.selectedSeats.map(({ id, price }) => ({ seatId: id, amount: price })),
    createdAt: new Date().toISOString(),
  };

  markSeats(database, booking.screening.id, booking.requestedIds, 'reserved');
  database.reservations.push(reservation);
  return reservation;
}

function createPurchase(
  database,
  booking,
  outcome,
  { channel = 'online', userId = null, paymentMethod = 'online' } = {},
) {
  const isSuccessful = outcome === 'success';
  const totalAmount = booking.selectedSeats.reduce((total, seat) => total + seat.price, 0);
  const order = {
    id: nextId(database.orders),
    screeningId: booking.screening.id,
    seatIds: booking.requestedIds,
    seatPrices: booking.selectedSeats.map(({ id, price }) => ({ seatId: id, amount: price })),
    userId,
    totalAmount,
    currency: 'HUF',
    channel,
    paymentMethod,
    status: isSuccessful ? 'paid' : outcome === 'cancelled' ? 'cancelled' : 'payment_failed',
    createdAt: new Date().toISOString(),
  };
  const payment = {
    id: nextId(database.payments),
    paymentCode: nextCode(database.payments, 'paymentCode', 'PAY'),
    orderId: order.id,
    amount: totalAmount,
    currency: 'HUF',
    status: isSuccessful ? 'success' : outcome === 'cancelled' ? 'cancelled' : 'failed',
    method: paymentMethod,
    message: isSuccessful
      ? channel === 'cashier'
        ? paymentMethod === 'cash'
          ? 'Sikeres készpénzes pénztári fizetés.'
          : 'Sikeres bankkártyás pénztári fizetés.'
        : 'Sikeres online fizetés.'
      : outcome === 'cancelled'
        ? 'A fizetést megszakították; a helyek felszabadultak.'
        : 'A tesztfizetés sikertelen; a helyek felszabadultak.',
    createdAt: new Date().toISOString(),
  };

  database.orders.push(order);
  database.payments.push(payment);

  let tickets = [];
  if (isSuccessful) {
    markSeats(database, booking.screening.id, booking.requestedIds, 'sold');
    tickets = issueTickets(database, order);
  }

  return { order, payment, tickets, totalAmount };
}

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function requiredText(value, label, maximum = 120) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > maximum) {
    fail(`Adja meg a(z) ${label} mezőt (legfeljebb ${maximum} karakter).`);
  }
  return value.trim();
}

function positiveInteger(value, label, maximum = 100_000) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > maximum) {
    fail(`A(z) ${label} mezőnek 1 és ${maximum} közötti egész számnak kell lennie.`);
  }
  return number;
}

function nonNegativeInteger(value, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    fail(`A(z) ${label} mező nemnegatív egész szám kell legyen.`);
  }
  return number;
}

function validatePoster(value) {
  if (value === undefined || value === null || value === '') {
    return '';
  }
  if (
    typeof value !== 'string' ||
    value.length > 5_400_000 ||
    !(
      /^(https?:\/\/|\/)/.test(value) ||
      /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(value)
    )
  ) {
    fail('A plakát csak webcímmel vagy PNG, JPEG, WebP, GIF képfájlként adható meg.');
  }
  return value;
}

function adminOverview(database) {
  const reservations = database.reservations.map((reservation) => {
    const screening = database.screenings.find((item) => item.id === reservation.screeningId);
    const details = screening && screeningDetails(database, screening);
    const seats = screeningSeats(database, reservation.screeningId);
    return {
      ...reservation,
      ...details,
      id: reservation.id,
      reservationId: reservation.id,
      screeningId: reservation.screeningId,
      seats: seats
        .filter((seat) => reservation.seatIds.includes(seat.id))
        .map((seat) => seat.label),
    };
  });
  const sales = database.orders
    .filter((order) => order.status === 'paid')
    .map((order) => {
      const screening = database.screenings.find((item) => item.id === order.screeningId);
      const details = screening && screeningDetails(database, screening);
      const tickets = database.tickets.filter((ticket) => ticket.orderId === order.id);
      const seats = screeningSeats(database, order.screeningId);
      return {
        ...order,
        ...details,
        id: order.id,
        orderId: order.id,
        screeningId: order.screeningId,
        ticketCount: tickets.length,
        seats: seats.filter((seat) => order.seatIds.includes(seat.id)).map((seat) => seat.label),
      };
    });

  return {
    venues: database.venues,
    halls: database.halls,
    sectors: database.sectors,
    movies: database.movies,
    screenings: database.screenings
      .map((screening) => ({
        ...screening,
        ...screeningDetails(database, screening),
        basePrice: screeningBasePrice(database, screening),
      }))
      .filter((screening) => screening.title),
    seats: database.seats,
    sectorPrices: database.sectorPrices ?? [],
    reservations,
    sales,
    users: database.users.map(({ password, ...user }) => user),
  };
}

function createHallSeats(database, screeningId, hall) {
  for (let row = 1; row <= hall.rows; row += 1) {
    const sector = database.sectors.find(
      (item) => item.hallId === hall.id && row >= item.rowFrom && row <= item.rowTo,
    );
    if (!sector) {
      continue;
    }
    for (let number = 1; number <= hall.seatsPerRow; number += 1) {
      database.seats.push({
        id: nextId(database.seats),
        screeningId,
        sectorId: sector.id,
        row,
        number,
        status: 'free',
      });
    }
  }
}

function syncHallSeats(database, hall) {
  for (const screening of database.screenings.filter((item) => item.hallId === hall.id)) {
    const existing = database.seats.filter((seat) => seat.screeningId === screening.id);
    const retained = [];
    for (const seat of existing) {
      const sector = database.sectors.find(
        (item) => item.hallId === hall.id && seat.row >= item.rowFrom && seat.row <= item.rowTo,
      );
      const inLayout = sector && seat.row <= hall.rows && seat.number <= hall.seatsPerRow;
      if (!inLayout && ['reserved', 'sold'].includes(seat.status)) {
        fail('A foglalt vagy eladott székek miatt a terem elrendezése nem módosítható.', 409);
      }
      if (inLayout) {
        seat.sectorId = sector.id;
        retained.push(seat);
      }
    }
    database.seats = database.seats.filter((seat) => seat.screeningId !== screening.id);
    database.seats.push(...retained);
    createHallSeats(database, screening.id, hall);
  }
}

function saveAdminEntity(database, collection, id, body) {
  const item = database[collection].find((entry) => entry.id === id);
  if (!item) {
    fail('A keresett elem nem található.', 404);
  }

  if (collection === 'venues') {
    Object.assign(item, {
      name: requiredText(body.name, 'helyszín neve'),
      city: requiredText(body.city, 'város'),
      address: requiredText(body.address, 'cím'),
    });
  } else if (collection === 'halls') {
    const rows = positiveInteger(body.rows, 'sorok száma', 100);
    const seatsPerRow = positiveInteger(body.seatsPerRow, 'székek száma soronként', 100);
    const venueId = positiveInteger(body.venueId, 'helyszín');
    if (!database.venues.some((venue) => venue.id === venueId)) {
      fail('A kiválasztott helyszín nem található.');
    }
    item.name = requiredText(body.name, 'terem neve');
    item.venueId = venueId;
    item.rows = rows;
    item.seatsPerRow = seatsPerRow;
    const hallSectors = database.sectors.filter((sector) => sector.hallId === id);
    for (const sector of hallSectors) {
      if (sector.rowFrom > rows) {
        database.sectors = database.sectors.filter((entry) => entry.id !== sector.id);
      } else {
        sector.rowTo = Math.min(sector.rowTo, rows);
      }
    }
    const remaining = database.sectors.filter((sector) => sector.hallId === id);
    const lastSector = remaining.sort((left, right) => left.rowTo - right.rowTo).at(-1);
    if (lastSector && lastSector.rowTo < rows) {
      lastSector.rowTo = rows;
    }
    syncHallSeats(database, item);
  } else if (collection === 'movies') {
    item.title = requiredText(body.title, 'előadás címe');
    item.type = requiredText(body.type, 'típus', 40);
    item.description = typeof body.description === 'string' ? body.description.trim() : '';
    item.durationMinutes = positiveInteger(body.durationMinutes, 'hossz', 1_000);
    item.posterUrl = validatePoster(body.posterUrl);
    item.active = body.active !== false;
  } else if (collection === 'screenings') {
    const movieId = positiveInteger(body.movieId, 'előadás');
    const hallId = positiveInteger(body.hallId, 'terem');
    const hall = database.halls.find((entry) => entry.id === hallId);
    if (!database.movies.some((movie) => movie.id === movieId) || !hall) {
      fail('A kiválasztott előadás vagy terem nem található.');
    }
    if (!database.sectors.some((sector) => sector.hallId === hallId)) {
      fail('A teremhez előbb legalább egy szektort kell beállítani.');
    }
    const startsAt = requiredText(body.startsAt, 'időpont', 40);
    if (!Number.isFinite(Date.parse(startsAt))) {
      fail('Adjon meg érvényes időpontot.');
    }
    if (
      database.screenings.some(
        (screening) =>
          screening.id !== id && screening.hallId === hallId && screening.startsAt === startsAt,
      )
    ) {
      fail('Ebben a teremben erre az időpontra már van előadás.');
    }
    if (item.hallId !== hallId) {
      if (
        database.seats.some(
          (seat) => seat.screeningId === id && ['reserved', 'sold'].includes(seat.status),
        )
      ) {
        fail('Foglalás vagy eladott jegy mellett az előadás terme nem módosítható.', 409);
      }
      database.seats = database.seats.filter((seat) => seat.screeningId !== id);
      createHallSeats(database, id, hall);
    }
    item.movieId = movieId;
    item.hallId = hallId;
    item.startsAt = startsAt;
    item.basePrice = nonNegativeInteger(body.basePrice, 'alapár');
    item.active = body.active !== false;
  } else if (collection === 'users') {
    const name = requiredText(body.name, 'név');
    const email = requiredText(body.email, 'e-mail-cím', 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      fail('Adjon meg érvényes e-mail-címet.');
    }
    if (database.users.some((user) => user.id !== id && user.email.toLowerCase() === email)) {
      fail('Ezzel az e-mail-címmel már létezik felhasználó.');
    }
    if (
      !['admin', 'cashier'].includes(body.role) &&
      !(body.role === 'visitor' && item.role === 'visitor')
    ) {
      fail('A szerepkör adminisztrátor vagy pénztáros lehet.');
    }
    item.name = name;
    item.email = email;
    item.role = body.role;
    item.active = body.active !== false;
    if (body.password) {
      const password = requiredText(body.password, 'jelszó', 128);
      if (password.length < 8) {
        fail('A jelszónak legalább 8 karakter hosszúnak kell lennie.');
      }
      item.password = hashPassword(password);
    }
  }
  return item;
}

function createAdminEntity(database, collection, body) {
  const id = nextId(database[collection]);
  if (collection === 'venues') {
    const venue = {
      id,
      name: requiredText(body.name, 'helyszín neve'),
      city: requiredText(body.city, 'város'),
      address: requiredText(body.address, 'cím'),
    };
    database.venues.push(venue);
    return venue;
  }
  if (collection === 'halls') {
    const venueId = positiveInteger(body.venueId, 'helyszín');
    if (!database.venues.some((venue) => venue.id === venueId)) {
      fail('A kiválasztott helyszín nem található.');
    }
    const hall = {
      id,
      venueId,
      name: requiredText(body.name, 'terem neve'),
      rows: positiveInteger(body.rows, 'sorok száma', 100),
      seatsPerRow: positiveInteger(body.seatsPerRow, 'székek száma soronként', 100),
    };
    database.halls.push(hall);
    database.sectors.push({
      id: nextId(database.sectors),
      hallId: id,
      name: 'Alap szektor',
      rowFrom: 1,
      rowTo: hall.rows,
      priceCategory: 'standard',
    });
    return hall;
  }
  if (collection === 'sectors') {
    const hallId = positiveInteger(body.hallId, 'terem');
    const hall = database.halls.find((entry) => entry.id === hallId);
    if (!hall) {
      fail('A kiválasztott terem nem található.');
    }
    const rowFrom = positiveInteger(body.rowFrom, 'kezdősor', hall.rows);
    const rowTo = positiveInteger(body.rowTo, 'zárósor', hall.rows);
    if (rowFrom > rowTo) {
      fail('A kezdősor nem lehet nagyobb a zárósornál.');
    }
    const sector = {
      id,
      hallId,
      name: requiredText(body.name, 'szektor neve'),
      rowFrom,
      rowTo,
      priceCategory: requiredText(body.priceCategory ?? 'standard', 'árkategória', 40),
    };
    database.sectors.push(sector);
    const overlappingSectors = database.sectors.filter(
      (item) =>
        item.id !== sector.id &&
        item.hallId === hallId &&
        rowFrom <= item.rowTo &&
        rowTo >= item.rowFrom,
    );
    for (const existing of overlappingSectors) {
      const previousRowTo = existing.rowTo;
      const hasRowsBefore = existing.rowFrom < rowFrom;
      const hasRowsAfter = existing.rowTo > rowTo;
      if (hasRowsBefore && hasRowsAfter) {
        existing.rowTo = rowFrom - 1;
        const remainingSector = {
          ...existing,
          id: nextId(database.sectors),
          rowFrom: rowTo + 1,
          rowTo: previousRowTo,
        };
        database.sectors.push(remainingSector);
        const inheritedPrices = database.sectorPrices
          .filter((price) => price.sectorId === existing.id)
          .map((price) => ({ ...price, sectorId: remainingSector.id }));
        database.sectorPrices.push(...inheritedPrices);
      } else if (hasRowsBefore) {
        existing.rowTo = rowFrom - 1;
      } else if (hasRowsAfter) {
        existing.rowFrom = rowTo + 1;
      } else {
        database.sectors = database.sectors.filter((item) => item.id !== existing.id);
        database.sectorPrices = database.sectorPrices.filter(
          (price) => price.sectorId !== existing.id,
        );
      }
    }
    syncHallSeats(database, hall);
    return sector;
  }
  if (collection === 'movies') {
    const movie = {
      id,
      title: '',
      type: '',
      description: '',
      durationMinutes: 1,
      posterUrl: '',
      active: true,
    };
    database.movies.push(movie);
    const saved = saveAdminEntity(database, 'movies', id, body);
    return saved;
  }
  if (collection === 'screenings') {
    const screening = {
      id,
      movieId: 0,
      hallId: 0,
      startsAt: '',
      active: true,
      basePrice: 0,
    };
    database.screenings.push(screening);
    saveAdminEntity(database, 'screenings', id, body);
    return screening;
  }
  if (collection === 'users') {
    if (!body.password || typeof body.password !== 'string' || body.password.length < 8) {
      fail('Új felhasználó létrehozásához legalább 8 karakteres jelszó szükséges.');
    }
    const user = {
      id,
      name: '',
      email: '',
      role: '',
      active: true,
      password: '',
    };
    database.users.push(user);
    const saved = saveAdminEntity(database, 'users', id, body);
    return saved;
  }
  fail('Ez az elem nem hozható létre.', 404);
}

function updateSector(database, id, body) {
  const sector = database.sectors.find((item) => item.id === id);
  if (!sector) {
    fail('A keresett szektor nem található.', 404);
  }
  const hall = database.halls.find((item) => item.id === sector.hallId);
  const rowFrom = positiveInteger(body.rowFrom, 'kezdősor', hall.rows);
  const rowTo = positiveInteger(body.rowTo, 'zárósor', hall.rows);
  if (rowFrom > rowTo) {
    fail('A kezdősor nem lehet nagyobb a zárósornál.');
  }
  if (
    database.sectors.some(
      (item) =>
        item.id !== id &&
        item.hallId === sector.hallId &&
        rowFrom <= item.rowTo &&
        rowTo >= item.rowFrom,
    )
  ) {
    fail('A megadott sorok már egy másik szektorhoz tartoznak.');
  }
  sector.name = requiredText(body.name, 'szektor neve');
  sector.rowFrom = rowFrom;
  sector.rowTo = rowTo;
  sector.priceCategory = requiredText(
    body.priceCategory ?? sector.priceCategory,
    'árkategória',
    40,
  );
  syncHallSeats(database, hall);
  return sector;
}

function updateScreeningPrices(database, screeningId, body) {
  const screening = database.screenings.find((item) => item.id === screeningId);
  if (!screening) {
    fail('Az előadás nem található.', 404);
  }
  screening.basePrice = nonNegativeInteger(body.basePrice, 'alapár');
  if (Array.isArray(body.sectorPrices)) {
    for (const entry of body.sectorPrices) {
      const sector = database.sectors.find((item) => item.id === Number(entry.sectorId));
      const existing = database.sectorPrices.find(
        (item) => item.screeningId === screeningId && item.sectorId === Number(entry.sectorId),
      );
      if (!sector || sector.hallId !== screening.hallId) {
        fail('Az egyik kiválasztott szektor nem ehhez a teremhez tartozik.');
      }
      if (entry.amount === null || entry.amount === '') {
        database.sectorPrices = database.sectorPrices.filter((item) => item !== existing);
      } else {
        const amount = nonNegativeInteger(entry.amount, 'szektorár');
        if (existing) {
          existing.amount = amount;
        } else {
          database.sectorPrices.push({ screeningId, sectorId: sector.id, amount });
        }
      }
    }
  }
  if (Array.isArray(body.seatPrices)) {
    for (const entry of body.seatPrices) {
      const seat = database.seats.find(
        (item) => item.id === Number(entry.seatId) && item.screeningId === screeningId,
      );
      if (!seat) {
        fail('Az egyik kiválasztott szék nem ehhez az előadáshoz tartozik.');
      }
      seat.price =
        entry.amount === null || entry.amount === ''
          ? undefined
          : nonNegativeInteger(entry.amount, 'székár');
    }
  }
  return screening;
}

function normalizePricing(database) {
  let changed = false;
  for (const screening of database.screenings) {
    if (!Number.isInteger(screening.basePrice)) {
      screening.basePrice =
        database.prices.find((item) => item.priceCategory === 'standard')?.amount ?? 0;
      changed = true;
      for (const sector of database.sectors.filter((item) => {
        const hall = database.halls.find((entry) => entry.id === screening.hallId);
        return hall && item.hallId === hall.id;
      })) {
        const legacyAmount = database.prices.find(
          (item) => item.priceCategory === sector.priceCategory,
        )?.amount;
        if (
          Number.isInteger(legacyAmount) &&
          legacyAmount !== screening.basePrice &&
          !database.sectorPrices.some(
            (item) => item.screeningId === screening.id && item.sectorId === sector.id,
          )
        ) {
          database.sectorPrices.push({
            screeningId: screening.id,
            sectorId: sector.id,
            amount: legacyAmount,
          });
        }
      }
    }
  }
  return changed;
}

function stripeSecret() {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) {
    fail('A Stripe tesztkörnyezet nincs beállítva a szerveren.', 503);
  }
  return secret;
}

function requireStripeConfiguration() {
  stripeSecret();
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    fail('A fizetéshez STRIPE_WEBHOOK_SECRET beállítása is szükséges.', 503);
  }
}

async function stripeRequest(method, path, parameters, idempotencyKey) {
  const options = {
    method,
    headers: { Authorization: `Bearer ${stripeSecret()}` },
  };
  let url = `https://api.stripe.com/v1${path}`;
  if (method === 'GET') {
    url += `?${parameters.toString()}`;
  } else {
    options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey) {
      options.headers['Idempotency-Key'] = idempotencyKey;
    }
    options.body = parameters.toString();
  }
  const response = await fetch(url, options);
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error?.message ?? 'A fizetési szolgáltató hibát jelzett.');
  }
  return result;
}

async function createStripeCheckoutSession(booking, order) {
  const origin = process.env.FRONTEND_ORIGIN ?? 'http://localhost:4200';
  const parameters = new URLSearchParams({
    mode: 'payment',
    success_url: `${origin}/?payment=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/?payment=cancelled&session_id={CHECKOUT_SESSION_ID}`,
    customer_email: booking.customerEmail,
    'metadata[orderId]': String(order.id),
    expires_at: String(Math.floor(Date.now() / 1000) + 31 * 60),
  });
  booking.selectedSeats.forEach((seat, index) => {
    parameters.set(`line_items[${index}][price_data][currency]`, 'huf');
    parameters.set(`line_items[${index}][price_data][unit_amount]`, String(seat.price));
    parameters.set(
      `line_items[${index}][price_data][product_data][name]`,
      `${booking.details.title} - ${seat.label}`,
    );
    parameters.set(`line_items[${index}][quantity]`, '1');
  });
  const session = await stripeRequest(
    'POST',
    '/checkout/sessions',
    parameters,
    `booking-order-${order.id}`,
  );
  if (typeof session.id !== 'string' || typeof session.url !== 'string') {
    throw new Error('A Stripe nem adott vissza fizetési hivatkozást.');
  }
  return session;
}

async function getStripeCheckoutSession(sessionId) {
  return stripeRequest('GET', `/checkout/sessions/${encodeURIComponent(sessionId)}`, new URLSearchParams());
}

async function expireStripeCheckoutSession(sessionId) {
  return stripeRequest(
    'POST',
    `/checkout/sessions/${encodeURIComponent(sessionId)}/expire`,
    new URLSearchParams(),
    `cancel-${sessionId}`,
  );
}

function createPendingStripeOrder(database, booking) {
  const totalAmount = booking.selectedSeats.reduce((total, seat) => total + seat.price, 0);
  const order = {
    id: nextId(database.orders),
    screeningId: booking.screening.id,
    seatIds: booking.requestedIds,
    seatPrices: booking.selectedSeats.map(({ id, price }) => ({ seatId: id, amount: price })),
    userId: null,
    totalAmount,
    currency: 'HUF',
    channel: 'online',
    paymentMethod: 'stripe_checkout',
    status: 'payment_pending',
    createdAt: new Date().toISOString(),
  };
  const payment = {
    id: nextId(database.payments),
    paymentCode: nextCode(database.payments, 'paymentCode', 'PAY'),
    orderId: order.id,
    amount: totalAmount,
    currency: 'HUF',
    status: 'pending',
    method: 'stripe_checkout',
    message: 'A fizetés folyamatban van.',
    createdAt: new Date().toISOString(),
  };
  database.orders.push(order);
  database.payments.push(payment);
  markSeats(database, booking.screening.id, booking.requestedIds, 'reserved');
  return { order, payment };
}

function issueTickets(database, order) {
  const existing = database.tickets.filter((ticket) => ticket.orderId === order.id);
  if (existing.length > 0) {
    return existing;
  }
  const resolvedSeats = screeningSeats(database, order.screeningId);
  const tickets = [];
  for (const seatId of order.seatIds) {
    const storedPrice = order.seatPrices?.find((item) => item.seatId === seatId)?.amount;
    const seat = resolvedSeats.find((item) => item.id === seatId);
    tickets.push({
      id: nextId(database.tickets) + tickets.length,
      ticketCode: nextCode([...database.tickets, ...tickets], 'ticketCode', 'JEGY'),
      orderId: order.id,
      screeningId: order.screeningId,
      seatId,
      price: storedPrice ?? seat?.price ?? 0,
      issuedAt: new Date().toISOString(),
    });
  }
  database.tickets.push(...tickets);
  return tickets;
}

function fulfillStripeOrder(database, session) {
  const orderId = Number(session.metadata?.orderId);
  const order = database.orders.find(
    (item) => item.id === orderId && item.stripeSessionId === session.id,
  );
  if (!order) {
    fail('A fizetési munkamenethez nem található rendelés.', 404);
  }
  if (order.status === 'paid') {
    return { order, tickets: database.tickets.filter((ticket) => ticket.orderId === order.id) };
  }
  if (
    order.status !== 'payment_pending' ||
    session.payment_status !== 'paid' ||
    session.currency !== 'huf' ||
    session.amount_total !== order.totalAmount
  ) {
    fail('A Stripe visszaigazolása nem egyezik a függő fizetéssel.', 409);
  }
  const seats = database.seats.filter(
    (seat) => seat.screeningId === order.screeningId && order.seatIds.includes(seat.id),
  );
  if (seats.length !== order.seatIds.length || seats.some((seat) => seat.status !== 'reserved')) {
    fail('A fizetett helyek zárolása már nem érvényes.', 409);
  }
  order.status = 'paid';
  order.paidAt = new Date().toISOString();
  const payment = database.payments.find((item) => item.orderId === order.id);
  if (!payment) {
    fail('A rendelés fizetési adata hiányzik.', 500);
  }
  payment.status = 'success';
  payment.message = 'A Stripe sikeres fizetést igazolt vissza.';
  payment.providerPaymentId = session.payment_intent ?? null;
  markSeats(database, order.screeningId, order.seatIds, 'sold');
  return { order, tickets: issueTickets(database, order) };
}

function releaseStripeOrder(database, session, status, message) {
  const order = database.orders.find(
    (item) =>
      item.id === Number(session.metadata?.orderId) &&
      item.stripeSessionId === session.id &&
      item.status === 'payment_pending',
  );
  if (!order) {
    return false;
  }
  order.status = status;
  const payment = database.payments.find((item) => item.orderId === order.id);
  if (payment) {
    payment.status = status === 'cancelled' ? 'cancelled' : 'failed';
    payment.message = message;
  }
  for (const seat of database.seats) {
    if (
      seat.screeningId === order.screeningId &&
      order.seatIds.includes(seat.id) &&
      seat.status === 'reserved'
    ) {
      seat.status = 'free';
    }
  }
  return true;
}

async function readRawBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1_000_000) {
      fail('A webhook törzse túl nagy.', 413);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function verifyStripeWebhook(rawBody, signatureHeader) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    fail('A Stripe webhook nincs beállítva a szerveren.', 503);
  }
  const timestamp = /(?:^|,)t=(\d+)/.exec(signatureHeader ?? '')?.[1];
  const signatures = [...(signatureHeader ?? '').matchAll(/(?:^|,)v1=([a-f\d]+)/g)].map(
    (match) => Buffer.from(match[1], 'hex'),
  );
  if (!timestamp || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 || signatures.length === 0) {
    fail('A Stripe webhook aláírása érvénytelen vagy lejárt.', 400);
  }
  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody.toString('utf8')}`)
    .digest();
  if (!signatures.some((signature) => signature.length === expected.length && timingSafeEqual(signature, expected))) {
    fail('A Stripe webhook aláírása érvénytelen vagy lejárt.', 400);
  }
  try {
    return JSON.parse(rawBody.toString('utf8'));
  } catch {
    fail('A Stripe webhook JSON-formátuma érvénytelen.', 400);
  }
}

function cashierOverview(database) {
  return {
    venues: database.venues,
    halls: database.halls,
    movies: database.movies.filter((movie) => movie.active !== false),
    screenings: database.screenings
      .filter((screening) => screening.active)
      .map((screening) => ({
        ...screeningDetails(database, screening),
        active: screening.active,
      }))
      .filter(Boolean)
      .sort((left, right) => left.startsAt.localeCompare(right.startsAt)),
  };
}

export function createApiServer({ databasePath = defaultDatabasePath } = {}) {
  const database = readDatabase(databasePath);
  database.sectorPrices ??= [];
  const pricingChanged = normalizePricing(database);
  const inventoryChanged = completeSeatInventory(database);
  if (pricingChanged || inventoryChanged) {
    saveDatabase(databasePath, database);
  }

  return createServer(async (request, response) => {
    const origin = request.headers.origin;
    if (origin && !allowedOrigins.has(origin)) {
      send(response, 403, { error: 'Ez a webhely nem jogosult az API elérésére.' });
      return;
    }
    if (origin) {
      response.setHeader('Access-Control-Allow-Origin', origin);
      response.setHeader('Vary', 'Origin');
    }
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }

    const url = new URL(request.url, 'http://localhost');
    const databaseSnapshot = JSON.stringify(database);
    const snapshotVersion = databaseVersions.get(database) ?? 0;
    try {
      if (request.method === 'GET' && url.pathname === '/api/health') {
        send(response, 200, { status: 'ok' });
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/auth/login') {
        const body = await readJsonBody(request);
        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
        const user = database.users.find(
          (item) => typeof item.email === 'string' && item.email.toLowerCase() === email,
        );
        if (
          !user ||
          !user.active ||
          !['admin', 'cashier'].includes(user.role) ||
          typeof body?.password !== 'string' ||
          !verifyPassword(body.password, user.password)
        ) {
          send(response, 401, { error: 'Hibás belépési adatok vagy nem jogosult fiók.' });
          return;
        }
        if (!user.password.startsWith('scrypt$')) {
          user.password = hashPassword(user.password);
          saveDatabase(databasePath, database);
        }
        const { password, ...safeUser } = user;
        send(response, 200, {
          token: createAccessToken(user),
          expiresIn: tokenLifetimeSeconds,
          user: safeUser,
        });
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/payments/stripe/webhook') {
        const rawBody = await readRawBody(request);
        const event = verifyStripeWebhook(rawBody, request.headers['stripe-signature']);
        const session = event.data?.object;
        if (session?.id) {
          if (
            ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(
              event.type,
            ) &&
            session.payment_status === 'paid'
          ) {
            fulfillStripeOrder(database, session);
            saveDatabase(databasePath, database);
          } else if (event.type === 'checkout.session.expired') {
            if (releaseStripeOrder(database, session, 'expired', 'A fizetési munkamenet lejárt.')) {
              saveDatabase(databasePath, database);
            }
          } else if (event.type === 'checkout.session.async_payment_failed') {
            if (releaseStripeOrder(database, session, 'payment_failed', 'A Stripe fizetés sikertelen.')) {
              saveDatabase(databasePath, database);
            }
          }
        }
        send(response, 200, { received: true });
        return;
      }

      if (url.pathname === '/api/auth/me' && request.method === 'GET') {
        const user = authenticateRequest(request, database);
        const { password, ...safeUser } = user;
        send(response, 200, safeUser);
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/screenings') {
        const screenings = database.screenings
          .filter((screening) => screening.active)
          .map((screening) => screeningDetails(database, screening))
          .filter(Boolean)
          .sort((left, right) => left.startsAt.localeCompare(right.startsAt));
        send(response, 200, screenings);
        return;
      }

      let authenticatedUser = null;
      if (url.pathname === '/api/admin' || url.pathname.startsWith('/api/admin/')) {
        authenticatedUser = authenticateRequest(request, database);
        requireRole(authenticatedUser, ['admin']);
      } else if (url.pathname === '/api/cashier' || url.pathname.startsWith('/api/cashier/')) {
        authenticatedUser = authenticateRequest(request, database);
        requireRole(authenticatedUser, ['admin', 'cashier']);
      }

      if (request.method === 'GET' && url.pathname === '/api/cashier') {
        send(response, 200, cashierOverview(database));
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/cashier/reservations') {
        const code = url.searchParams.get('code')?.trim().toUpperCase();
        const reservation = database.reservations.find(
          (item) => item.reservationCode === code && item.status === 'active',
        );
        if (!reservation) {
          fail('Aktív foglalás nem található ezzel az azonosítóval.', 404);
        }
        const screening = database.screenings.find(
          (item) => item.id === reservation.screeningId,
        );
        const seats = screeningSeats(database, reservation.screeningId)
          .filter((seat) => reservation.seatIds.includes(seat.id))
          .map((seat) => ({
            ...seat,
            price:
              reservation.seatPrices?.find((item) => item.seatId === seat.id)?.amount ??
              seat.price,
          }));
        send(response, 200, {
          reservation,
          screening: screeningDetails(database, screening),
          seats,
        });
        return;
      }

      if (
        request.method === 'POST' &&
        ['/api/cashier/reservations', '/api/cashier/sales'].includes(url.pathname)
      ) {
        const body = await readJsonBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          send(response, 400, { error: 'A kérés törzsének JSON-objektumnak kell lennie.' });
          return;
        }
        const booking = validateBooking(database, body, { requireEmail: false });
        if (booking.error) {
          send(response, booking.status, { error: booking.error });
          return;
        }
        if (url.pathname === '/api/cashier/reservations') {
          const reservation = createReservation(database, booking, {
            channel: 'cashier',
            userId: authenticatedUser.id,
          });
          saveDatabase(databasePath, database);
          send(response, 201, { reservation, screening: booking.details, seats: booking.selectedSeats });
          return;
        }
        if (!['cash', 'card'].includes(body.paymentMethod)) {
          send(response, 400, { error: 'Válasszon készpénzes vagy bankkártyás fizetést.' });
          return;
        }
        const purchase = createPurchase(database, booking, 'success', {
          channel: 'cashier',
          userId: authenticatedUser.id,
          paymentMethod: body.paymentMethod,
        });
        saveDatabase(databasePath, database);
        send(response, 201, {
          ...purchase,
          screening: booking.details,
          seats: booking.selectedSeats,
          customerName: booking.customerName,
          customerEmail: booking.customerEmail,
        });
        return;
      }

      const reservationIssue = /^\/api\/cashier\/reservations\/(\d+)\/issue$/.exec(url.pathname);
      if (request.method === 'POST' && reservationIssue) {
        const reservation = database.reservations.find(
          (item) => item.id === Number(reservationIssue[1]) && item.status === 'active',
        );
        if (!reservation) {
          send(response, 404, { error: 'Aktív foglalás nem található.' });
          return;
        }
        const body = await readJsonBody(request);
        if (!['cash', 'card'].includes(body?.paymentMethod)) {
          send(response, 400, { error: 'Válasszon készpénzes vagy bankkártyás fizetést.' });
          return;
        }
        const screening = database.screenings.find(
          (item) => item.id === reservation.screeningId && item.active,
        );
        const details = screening && screeningDetails(database, screening);
        const currentSeats = screeningSeats(database, reservation.screeningId).filter((seat) =>
          reservation.seatIds.includes(seat.id),
        );
        if (
          !screening ||
          currentSeats.length !== reservation.seatIds.length ||
          currentSeats.some((seat) => seat.status !== 'reserved')
        ) {
          fail('A foglalás helyei már nem válthatók jegyre.', 409);
        }
        const selectedSeats = currentSeats.map((seat) => ({
          ...seat,
          price:
            reservation.seatPrices?.find((item) => item.seatId === seat.id)?.amount ?? seat.price,
        }));
        const booking = {
          screening,
          details,
          selectedSeats,
          requestedIds: reservation.seatIds,
          customerName: reservation.customerName,
          customerEmail: reservation.customerEmail,
        };
        const purchase = createPurchase(database, booking, 'success', {
          channel: 'cashier',
          userId: authenticatedUser.id,
          paymentMethod: body.paymentMethod,
        });
        reservation.status = 'converted';
        reservation.convertedOrderId = purchase.order.id;
        saveDatabase(databasePath, database);
        send(response, 201, {
          ...purchase,
          screening: details,
          seats: selectedSeats,
          customerName: reservation.customerName,
          customerEmail: reservation.customerEmail,
        });
        return;
      }

      if (
        request.method === 'GET' &&
        url.pathname === '/api/payments/stripe/confirm'
      ) {
        const sessionId = url.searchParams.get('session_id');
        const order = database.orders.find((item) => item.stripeSessionId === sessionId);
        if (!order) {
          fail('A fizetési munkamenet nem található.', 404);
        }
        const session = await getStripeCheckoutSession(sessionId);
        let tickets = database.tickets.filter((ticket) => ticket.orderId === order.id);
        if (session.payment_status === 'paid') {
          tickets = fulfillStripeOrder(database, session).tickets;
          saveDatabase(databasePath, database);
        } else if (session.status === 'expired') {
          if (releaseStripeOrder(database, session, 'expired', 'A fizetési munkamenet lejárt.')) {
            saveDatabase(databasePath, database);
          }
        }
        send(response, 200, {
          orderId: order.id,
          status: order.status,
          tickets,
          totalAmount: order.totalAmount,
          seats: orderSeatDetails(database, order),
          screening: screeningDetails(
            database,
            database.screenings.find((item) => item.id === order.screeningId),
          ),
        });
        return;
      }

      if (request.method === 'POST' && url.pathname === '/api/payments/stripe/cancel') {
        const body = await readJsonBody(request);
        if (typeof body?.sessionId !== 'string' || !body.sessionId) {
          fail('A fizetési munkamenet azonosítója kötelező.');
        }
        const order = database.orders.find((item) => item.stripeSessionId === body.sessionId);
        if (!order) {
          fail('A fizetési munkamenet nem található.', 404);
        }
        let session = await getStripeCheckoutSession(body.sessionId);
        if (session.payment_status === 'paid') {
          fulfillStripeOrder(database, session);
        } else if (session.status === 'open') {
          session = await expireStripeCheckoutSession(body.sessionId);
        }
        if (session.status === 'expired') {
          releaseStripeOrder(database, session, 'cancelled', 'A fizetés megszakadt; a helyek felszabadultak.');
        }
        saveDatabase(databasePath, database);
        send(response, 200, {
          orderId: order.id,
          status: order.status,
          tickets: database.tickets.filter((ticket) => ticket.orderId === order.id),
          totalAmount: order.totalAmount,
          seats: orderSeatDetails(database, order),
          screening: screeningDetails(
            database,
            database.screenings.find((item) => item.id === order.screeningId),
          ),
        });
        return;
      }

      if (request.method === 'GET' && url.pathname === '/api/admin') {
        send(response, 200, adminOverview(database));
        return;
      }

      const adminCollection = /^\/api\/admin\/(venues|halls|sectors|movies|screenings|users)$/.exec(
        url.pathname,
      );
      if (request.method === 'POST' && adminCollection) {
        const body = await readJsonBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          send(response, 400, { error: 'A kérés törzsének JSON-objektumnak kell lennie.' });
          return;
        }
        const entity = createAdminEntity(database, adminCollection[1], body);
        saveDatabase(databasePath, database);
        const { password, ...safeEntity } = entity;
        send(response, 201, adminCollection[1] === 'users' ? safeEntity : entity);
        return;
      }

      const adminItem = /^\/api\/admin\/(venues|halls|movies|screenings|users)\/(\d+)$/.exec(
        url.pathname,
      );
      if (request.method === 'PATCH' && adminItem) {
        const body = await readJsonBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          send(response, 400, { error: 'A kérés törzsének JSON-objektumnak kell lennie.' });
          return;
        }
        const item = saveAdminEntity(database, adminItem[1], Number(adminItem[2]), body);
        saveDatabase(databasePath, database);
        const { password, ...safeItem } = item;
        send(response, 200, adminItem[1] === 'users' ? safeItem : item);
        return;
      }

      const adminSector = /^\/api\/admin\/sectors\/(\d+)$/.exec(url.pathname);
      if (request.method === 'PATCH' && adminSector) {
        const body = await readJsonBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          send(response, 400, { error: 'A kérés törzsének JSON-objektumnak kell lennie.' });
          return;
        }
        const sector = updateSector(database, Number(adminSector[1]), body);
        saveDatabase(databasePath, database);
        send(response, 200, sector);
        return;
      }

      const screeningPrices = /^\/api\/admin\/screenings\/(\d+)\/prices$/.exec(url.pathname);
      if (request.method === 'PATCH' && screeningPrices) {
        const body = await readJsonBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          send(response, 400, { error: 'A kérés törzsének JSON-objektumnak kell lennie.' });
          return;
        }
        updateScreeningPrices(database, Number(screeningPrices[1]), body);
        saveDatabase(databasePath, database);
        send(response, 200, { screeningId: Number(screeningPrices[1]), updated: true });
        return;
      }

      const adminSeat = /^\/api\/admin\/screenings\/(\d+)\/seats\/(\d+)$/.exec(url.pathname);
      if (request.method === 'PATCH' && adminSeat) {
        const screeningId = Number(adminSeat[1]);
        const seat = database.seats.find(
          (item) => item.id === Number(adminSeat[2]) && item.screeningId === screeningId,
        );
        if (!seat) {
          send(response, 404, { error: 'A szék nem található ebben az előadásban.' });
          return;
        }
        const body = await readJsonBody(request);
        if (typeof body?.blocked !== 'boolean') {
          send(response, 400, { error: 'A tiltás állapota kötelező.' });
          return;
        }
        if (body.blocked && ['reserved', 'sold'].includes(seat.status)) {
          send(response, 409, { error: 'Foglalt vagy eladott szék nem tiltható le.' });
          return;
        }
        if (!['blocked', 'free'].includes(seat.status)) {
          send(response, 409, { error: 'Ez a szék jelenleg nem módosítható.' });
          return;
        }
        seat.status = body.blocked ? 'blocked' : 'free';
        saveDatabase(databasePath, database);
        send(response, 200, { seatId: seat.id, status: seat.status });
        return;
      }

      const seatRoute = /^\/api\/screenings\/(\d+)\/seats$/.exec(url.pathname);
      if (request.method === 'GET' && seatRoute) {
        const screeningId = Number(seatRoute[1]);
        const screening = database.screenings.find(
          (item) => item.id === screeningId && item.active,
        );
        if (!screening) {
          send(response, 404, { error: 'Az előadás nem található.' });
          return;
        }
        send(response, 200, {
          screening: screeningDetails(database, screening),
          seats: screeningSeats(database, screeningId),
        });
        return;
      }

      if (
        request.method === 'POST' &&
        (url.pathname === '/api/reservations' || url.pathname === '/api/purchases')
      ) {
        const body = await readJsonBody(request);
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          send(response, 400, { error: 'A kérés törzsének JSON-objektumnak kell lennie.' });
          return;
        }
        const booking = validateBooking(database, body);
        if (booking.error) {
          send(response, booking.status, { error: booking.error });
          return;
        }

        if (url.pathname === '/api/reservations') {
          const reservation = createReservation(database, booking);
          saveDatabase(databasePath, database);
          send(response, 201, {
            reservation,
            screening: booking.details,
            seats: booking.selectedSeats,
          });
          return;
        }

        requireStripeConfiguration();
        const { order, payment } = createPendingStripeOrder(database, booking);
        saveDatabase(databasePath, database);
        let session;
        try {
          session = await createStripeCheckoutSession(booking, order);
        } catch (error) {
          order.status = 'payment_failed';
          payment.status = 'failed';
          payment.message = 'A Stripe Checkout munkamenet nem hozható létre.';
          markSeats(database, booking.screening.id, booking.requestedIds, 'free');
          saveDatabase(databasePath, database);
          send(response, 502, {
            error: error.message || 'Nem sikerült elindítani a Stripe fizetést.',
          });
          return;
        }
        order.stripeSessionId = session.id;
        payment.providerSessionId = session.id;
        saveDatabase(databasePath, database);
        send(response, 201, {
          orderId: order.id,
          totalAmount: order.totalAmount,
          currency: order.currency,
          sessionId: session.id,
          checkoutUrl: session.url,
        });
        return;
      }

      send(response, 404, { error: 'A kért API-végpont nem található.' });
    } catch (error) {
      if ((databaseVersions.get(database) ?? 0) === snapshotVersion) {
        const restored = JSON.parse(databaseSnapshot);
        for (const key of Object.keys(database)) {
          delete database[key];
        }
        Object.assign(database, restored);
      }
      send(response, error.status ?? 500, {
        error: error.status ? error.message : 'Váratlan szerverhiba történt.',
      });
      if (!error.status) {
        console.error(error);
      }
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 3000);
  const server = createApiServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Vigadó API fut: http://127.0.0.1:${port}`);
  });
}
