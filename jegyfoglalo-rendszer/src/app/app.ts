import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { BookingCheckoutComponent } from './components/booking-checkout/booking-checkout';
import { NavbarComponent } from './components/navbar/navbar';
import { ProgramComponent } from './components/program/program';
import { SeatMapComponent } from './components/seat-map/seat-map';
import {
  CheckoutConfirmation,
  CustomerDetails,
  Screening,
  Seat,
  StripeConfirmationResponse,
} from './models/public-booking';
import { AuthService } from './services/auth';
import { TicketApi } from './services/ticket-api';

@Component({
  selector: 'app-root',
  imports: [
    NavbarComponent,
    RouterOutlet,
    ProgramComponent,
    SeatMapComponent,
    BookingCheckoutComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit {
  private readonly ticketApi = inject(TicketApi);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);

  protected readonly isHome = signal(true);
  protected readonly screenings = signal<Screening[]>([]);
  protected readonly selectedScreeningId = signal<number | null>(null);
  protected readonly seats = signal<Seat[]>([]);
  protected readonly selectedSeatIds = signal<number[]>([]);
  protected readonly loadingSeats = signal(false);
  protected readonly bookingBusy = signal(false);
  protected readonly errorMessage = signal('');
  protected readonly screeningLoadError = signal('');
  protected readonly confirmation = signal<CheckoutConfirmation | null>(null);
  protected readonly selectedScreening = computed(
    () => this.screenings().find((item) => item.id === this.selectedScreeningId()) ?? null,
  );
  protected readonly selectedSeats = computed(() =>
    this.seats().filter((seat) => this.selectedSeatIds().includes(seat.id)),
  );

  ngOnInit(): void {
    this.isHome.set(
      !this.router.url.startsWith('/admin') && !this.router.url.startsWith('/cashier'),
    );
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) =>
        this.isHome.set(
          !event.urlAfterRedirects.startsWith('/admin') &&
            !event.urlAfterRedirects.startsWith('/cashier'),
        ),
      );
    this.auth.restoreSession().subscribe();
    this.handlePaymentRedirect();
    this.ticketApi.getScreenings().subscribe({
      next: (screenings) => {
        this.screeningLoadError.set('');
        this.screenings.set(screenings);
        if (screenings.length > 0 && this.selectedScreeningId() === null) {
          this.selectScreening(screenings[0].id);
        }
      },
      error: (error: unknown) => {
        const message = this.describeError(error);
        this.errorMessage.set(message);
        this.screeningLoadError.set(message);
      },
    });
  }

  protected selectScreening(screeningId: number): void {
    this.selectedScreeningId.set(screeningId);
    this.selectedSeatIds.set([]);
    this.confirmation.set(null);
    this.errorMessage.set('');
    this.loadingSeats.set(true);
    this.ticketApi.getSeats(screeningId).subscribe({
      next: (result) => {
        this.seats.set(result.seats);
        this.loadingSeats.set(false);
      },
      error: (error: unknown) => {
        this.seats.set([]);
        this.loadingSeats.set(false);
        this.errorMessage.set(this.describeError(error));
      },
    });
  }

  protected updateSelectedSeats(seatIds: number[]): void {
    this.selectedSeatIds.set(seatIds);
    this.confirmation.set(null);
    this.errorMessage.set('');
  }

  protected reserve(customer: CustomerDetails): void {
    const screeningId = this.selectedScreeningId();
    if (screeningId === null) {
      return;
    }

    this.submitBooking(() =>
      this.ticketApi.reserve(screeningId, this.selectedSeatIds(), customer).subscribe({
        next: (result) => {
          this.confirmation.set({
            kind: 'reservation',
            reservationCode: result.reservation.reservationCode,
            screening: result.screening,
            seats: result.seats,
          });
          this.refreshSeats(screeningId);
        },
        error: (error: unknown) => this.handleBookingError(error),
      }),
    );
  }

  protected purchase(customer: CustomerDetails): void {
    const screeningId = this.selectedScreeningId();
    if (screeningId === null) {
      return;
    }

    this.submitBooking(() =>
      this.ticketApi.purchase(screeningId, this.selectedSeatIds(), customer).subscribe({
        next: (result) => {
          const location = this.document.defaultView?.location;
          if (!location) {
            this.bookingBusy.set(false);
            this.errorMessage.set(
              'A fizetési oldal megnyitása nem támogatott ebben a környezetben.',
            );
            return;
          }
          location.assign(result.checkoutUrl);
        },
        error: (error: unknown) => this.handleBookingError(error),
      }),
    );
  }

  private handlePaymentRedirect(): void {
    const location = this.document.defaultView?.location;
    if (!location) {
      return;
    }
    const parameters = new URLSearchParams(location.search);
    const sessionId = parameters.get('session_id');
    if (!sessionId) {
      return;
    }
    const cancelled = parameters.get('payment') === 'cancelled';
    this.document.defaultView?.history.replaceState(null, '', location.pathname);
    const request = cancelled
      ? this.ticketApi.cancelStripeCheckout(sessionId)
      : this.ticketApi.confirmStripeCheckout(sessionId);
    request.subscribe({
      next: (result: StripeConfirmationResponse) => {
        this.selectedScreeningId.set(result.screening.id);
        const paymentStatus = result.status === 'paid' ? 'success' : result.status;
        this.confirmation.set({
          kind: 'purchase',
          paymentStatus,
          paymentMessage:
            paymentStatus === 'success'
              ? 'A Stripe visszaigazolta a fizetést, a jegyek elkészültek.'
              : paymentStatus === 'cancelled'
                ? 'A fizetést megszakította; a kiválasztott helyek újra elérhetők.'
                : paymentStatus === 'expired'
                  ? 'A fizetési idő lejárt, a helyek felszabadultak.'
                  : paymentStatus === 'payment_failed'
                    ? 'A fizetés nem sikerült, a helyek felszabadultak.'
                    : 'A fizetés visszaigazolása még folyamatban van.',
          tickets: result.tickets,
          screening: result.screening,
          seats: result.seats,
          totalAmount: result.totalAmount,
        });
        this.refreshSeats(result.screening.id);
      },
      error: (error: unknown) => this.handleBookingError(error),
    });
  }

  private submitBooking(action: () => void): void {
    if (this.selectedSeatIds().length === 0 || this.bookingBusy()) {
      return;
    }

    this.bookingBusy.set(true);
    this.errorMessage.set('');
    this.confirmation.set(null);
    action();
  }

  private handleBookingError(error: unknown): void {
    this.bookingBusy.set(false);
    this.errorMessage.set(this.describeError(error));
    const screeningId = this.selectedScreeningId();
    if (screeningId !== null) {
      this.refreshSeats(screeningId);
    }
  }

  private refreshSeats(screeningId: number): void {
    this.ticketApi.getSeats(screeningId).subscribe({
      next: (result) => {
        this.seats.set(result.seats);
        this.selectedSeatIds.set([]);
        this.bookingBusy.set(false);
      },
      error: (error: unknown) => {
        this.bookingBusy.set(false);
        this.errorMessage.set(this.describeError(error));
      },
    });
  }

  private describeError(error: unknown): string {
    if (error instanceof HttpErrorResponse && typeof error.error?.error === 'string') {
      return error.error.error;
    }

    return 'Nem sikerült kapcsolódni a szerverhez. Ellenőrizze, hogy a backend fut-e.';
  }
}
