# JegyfoglaloRendszer

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 21.2.23.

## Development server

Start the API and Angular development server together:

```bash
npm start
```

Open `http://localhost:4200/`. The application automatically reloads when source files change.

## Backend API

The public program, seat map, reservations, and purchases use a shared Node.js API and persistent
JSON data store. To run only one part, use two separate terminals:

```bash
npm run start:server
npm run start:client
```

The Angular development server forwards `/api` requests to the backend on port `3000`. Data is stored
in `server/db.json`; missing seats are generated from the hall and sector definitions on the first
backend start. Use a separate `DATABASE_PATH` for test runs so the demo data is not changed.

The administration section manages venues, halls, numbered seats and sectors, movies and screenings,
users, seat availability, and sales reports. Seat prices resolve in this order: seat override,
screening-specific sector override, then the screening base price. Poster uploads support PNG, JPEG,
WebP, and GIF files up to 4 MB.

Staff sign in with bearer tokens. Admin routes require the `admin` role; the separate `/cashier` page
and its API require `cashier` or `admin`. Demo accounts from the seed data:

| Role | E-mail | Password |
| --- | --- | --- |
| Administrator | `admin@vigado.hu` | `admin123` |
| Cashier | `penztaros@vigado.hu` | `penztar123` |

Change demo passwords before deployment. In production, set `AUTH_TOKEN_SECRET` to a random secret
of at least 32 characters. The development server generates a temporary secret if it is not set,
which invalidates tokens when the server restarts.

Online card purchases use Stripe Checkout. Set test-mode credentials in the server environment; never
commit them or enter card details into this application. For local development, create a private
environment file from the template:

```powershell
Copy-Item .env.example .env
```

Add your test-mode secret key to `.env` and keep the file private. Start Stripe CLI as described
below, copy its webhook signing secret into `STRIPE_WEBHOOK_SECRET`, then start the app:

```powershell
npm start
```

The API loads `.env` when it starts; restart the server after changing the file. On hosted servers,
configure the same values as server environment variables instead.

For local webhook delivery, start Stripe CLI in another terminal:

```bash
stripe listen --forward-to localhost:3000/api/payments/stripe/webhook
```

Use the webhook signing secret printed by Stripe CLI as `STRIPE_WEBHOOK_SECRET`. Checkout holds
selected seats for 31 minutes. Stripe's signed completion, failure, and expiry events update the
shared order and release seats when payment does not complete. The success return page also verifies
the Checkout session directly with Stripe. The app never receives or stores card details. A physical
cashier's cash or POS-terminal payment is recorded as a cashier sale.

Run the backend tests with:

```bash
npm run test:server
```

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
