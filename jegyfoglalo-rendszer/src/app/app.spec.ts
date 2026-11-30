import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { App } from './app';
import { Screening, Seat } from './models/public-booking';
import { routes } from './app.routes';
import { AuthService } from './services/auth';
import { TicketApi } from './services/ticket-api';

describe('App', () => {
  const screening: Screening = {
    id: 1,
    startsAt: '2026-12-05T17:00:00',
    movieId: 1,
    title: 'A nagy utazás',
    type: 'film',
    description: 'Családi kalandfilm.',
    durationMinutes: 112,
    posterUrl: '',
    venueName: 'Kisújszállási Vigadó',
    venueCity: 'Kisújszállás',
    venueAddress: 'Fő utca 1.',
    hallName: 'Nagyterem',
  };
  const seats: Seat[] = [
    {
      id: 1,
      label: 'A1',
      row: 1,
      number: 1,
      sectorId: 1,
      sectorName: 'Elsők',
      priceCategory: 'standard',
      price: 1800,
      status: 'free',
    },
    {
      id: 2,
      label: 'A2',
      row: 1,
      number: 2,
      sectorId: 1,
      sectorName: 'Elsők',
      priceCategory: 'standard',
      price: 1800,
      status: 'reserved',
    },
  ];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes),
        {
          provide: AuthService,
          useValue: {
            user: signal(null),
            accessToken: signal(null),
            restoreSession: () => of(null),
            login: () => of(null),
            logout: () => {},
          },
        },
        {
          provide: TicketApi,
          useValue: {
            getScreenings: () => of([screening]),
            getSeats: () => of({ screening, seats }),
            getAdminOverview: () =>
              of({
                venues: [],
                halls: [],
                sectors: [],
                movies: [],
                screenings: [],
                seats: [],
                sectorPrices: [],
                reservations: [],
                sales: [],
                users: [],
              }),
          },
        },
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the program heading', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Aktuális mozi- és színházműsor');
  });

  it('should update the checkout total when a free seat is selected', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    const seatButton = Array.from(
      compiled.querySelectorAll<HTMLButtonElement>('app-seat-map button'),
    ).find((button) => button.getAttribute('aria-label')?.startsWith('A1,'));

    expect(seatButton).toBeDefined();
    seatButton?.click();
    fixture.detectChanges();

    const total = compiled.querySelector('[aria-live="polite"]')?.textContent?.replace(/\s/g, '');
    expect(total).toContain('1800Ft');
  });
});
