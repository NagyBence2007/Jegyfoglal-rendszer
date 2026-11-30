import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../services/auth';
import { TicketApi } from '../../services/ticket-api';
import { CashierOverview, CashierReservationDetails } from '../../models/cashier';
import { Seat } from '../../models/public-booking';

@Component({
  selector: 'app-cashier',
  imports: [FormsModule],
  templateUrl: './cashier.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashierComponent implements OnInit {
  private readonly ticketApi = inject(TicketApi);
  private readonly auth = inject(AuthService);

  protected readonly user = this.auth.user;
  protected readonly overview = signal<CashierOverview | null>(null);
  protected readonly seatMap = signal<Seat[]>([]);
  protected readonly selectedSeatIds = signal<number[]>([]);
  protected readonly selectedReservation = signal<CashierReservationDetails | null>(null);
  protected readonly busy = signal(false);
  protected readonly errorMessage = signal('');
  protected readonly successMessage = signal('');

  protected venueFilterId = 0;
  protected hallFilterId = 0;
  protected movieFilterId = 0;
  protected screeningId = 0;
  protected customerName = '';
  protected customerEmail = '';
  protected paymentMethod: 'cash' | 'card' = 'cash';
  protected reservationCode = '';

  protected readonly screenings = computed(() => {
    const data = this.overview();
    return (data?.screenings ?? []).filter(
      (screening) =>
        (!this.venueFilterId || screening.venueId === this.venueFilterId) &&
        (!this.hallFilterId || screening.hallId === this.hallFilterId) &&
        (!this.movieFilterId || screening.movieId === this.movieFilterId),
    );
  });
  protected readonly halls = computed(() =>
    (this.overview()?.halls ?? []).filter(
      (hall) => !this.venueFilterId || hall.venueId === this.venueFilterId,
    ),
  );
  protected readonly selectedSeats = computed(() =>
    this.seatMap().filter((seat) => this.selectedSeatIds().includes(seat.id)),
  );
  protected readonly total = computed(() =>
    this.selectedSeats().reduce((sum, seat) => sum + seat.price, 0),
  );
  protected readonly selectedScreening = computed(
    () => this.screenings().find((item) => item.id === this.screeningId) ?? null,
  );
  protected readonly reservationTotal = computed(
    () => this.selectedReservation()?.seats.reduce((sum, seat) => sum + seat.price, 0) ?? 0,
  );

  ngOnInit(): void {
    this.ticketApi.getCashierOverview().subscribe({
      next: (overview) => {
        this.overview.set(overview);
        const firstScreening = overview.screenings[0];
        if (firstScreening) {
          this.selectScreening(firstScreening.id);
        }
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  protected onVenueChange(): void {
    this.hallFilterId = 0;
    this.reloadFilteredScreening();
  }

  protected onOtherFilterChange(): void {
    this.reloadFilteredScreening();
  }

  protected selectScreening(id: number): void {
    this.screeningId = Number(id) || 0;
    this.selectedSeatIds.set([]);
    this.selectedReservation.set(null);
    this.errorMessage.set('');
    this.successMessage.set('');
    if (!this.screeningId) {
      this.seatMap.set([]);
      return;
    }
    this.ticketApi.getSeats(this.screeningId).subscribe({
      next: (result) => this.seatMap.set(result.seats),
      error: (error: unknown) => this.showError(error),
    });
  }

  protected toggleSeat(seat: Seat): void {
    if (seat.status !== 'free' || this.busy()) {
      return;
    }
    this.selectedSeatIds.update((ids) =>
      ids.includes(seat.id) ? ids.filter((id) => id !== seat.id) : [...ids, seat.id],
    );
  }

  protected reserveSeats(): void {
    const screeningId = this.screeningId;
    if (!screeningId || this.selectedSeatIds().length === 0 || !this.customerName.trim()) {
      return;
    }
    this.busy.set(true);
    this.errorMessage.set('');
    this.successMessage.set('');
    this.ticketApi
      .createCashierReservation(screeningId, this.selectedSeatIds(), this.customerDetails())
      .subscribe({
        next: (result) => {
          this.successMessage.set(`Foglalás rögzítve: ${result.reservation.reservationCode}`);
          this.finishSeatAction(screeningId);
        },
        error: (error: unknown) => this.showError(error),
      });
  }

  protected sellSeats(): void {
    const screeningId = this.screeningId;
    if (!screeningId || this.selectedSeatIds().length === 0 || !this.customerName.trim()) {
      return;
    }
    this.busy.set(true);
    this.errorMessage.set('');
    this.successMessage.set('');
    this.ticketApi
      .sellAtCashier(
        screeningId,
        this.selectedSeatIds(),
        this.customerDetails(),
        this.paymentMethod,
      )
      .subscribe({
        next: (result) => {
          this.successMessage.set(
            `Jegyeladás sikeres: ${result.tickets.length} jegy · ${this.formatPrice(result.totalAmount)}.`,
          );
          this.finishSeatAction(screeningId);
        },
        error: (error: unknown) => this.showError(error),
      });
  }

  protected searchReservation(): void {
    if (!this.reservationCode.trim() || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.errorMessage.set('');
    this.successMessage.set('');
    this.ticketApi.getCashierReservation(this.reservationCode.trim()).subscribe({
      next: (result) => {
        this.selectedReservation.set(result);
        this.busy.set(false);
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  protected issueReservation(): void {
    const reservation = this.selectedReservation()?.reservation;
    if (!reservation || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.errorMessage.set('');
    this.successMessage.set('');
    this.ticketApi.issueCashierReservation(reservation.id, this.paymentMethod).subscribe({
      next: (result) => {
        this.successMessage.set(
          `Jegyek kiállítva: ${result.tickets.map((ticket) => ticket.ticketCode).join(', ')}`,
        );
        this.selectedReservation.set(null);
        this.reservationCode = '';
        this.busy.set(false);
        if (this.screeningId === reservation.screeningId) {
          this.refreshSeats(reservation.screeningId);
        }
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  protected seatStatusLabel(seat: Seat): string {
    if (this.selectedSeatIds().includes(seat.id)) {
      return 'Kiválasztva';
    }
    switch (seat.status) {
      case 'free':
        return 'Szabad';
      case 'reserved':
        return 'Foglalt';
      case 'sold':
        return 'Eladott';
      case 'blocked':
        return 'Letiltott';
    }
  }

  protected seatStatusMark(seat: Seat): string {
    if (this.selectedSeatIds().includes(seat.id)) {
      return '✓';
    }
    switch (seat.status) {
      case 'free':
        return 'SZ';
      case 'reserved':
        return 'F';
      case 'sold':
        return 'E';
      case 'blocked':
        return '×';
    }
  }

  protected formatPrice(price: number): string {
    return `${price.toLocaleString('hu-HU')} Ft`;
  }

  protected formatDateTime(value: string): string {
    return new Date(value).toLocaleString('hu-HU', { dateStyle: 'medium', timeStyle: 'short' });
  }

  private customerDetails(): { customerName: string; customerEmail: string } {
    return {
      customerName: this.customerName.trim(),
      customerEmail: this.customerEmail.trim(),
    };
  }

  private reloadFilteredScreening(): void {
    const first = this.screenings()[0];
    this.selectScreening(first?.id ?? 0);
  }

  private finishSeatAction(screeningId: number): void {
    this.customerName = '';
    this.customerEmail = '';
    this.selectedSeatIds.set([]);
    this.refreshSeats(screeningId);
  }

  private refreshSeats(screeningId: number): void {
    this.ticketApi.getSeats(screeningId).subscribe({
      next: (result) => {
        this.seatMap.set(result.seats);
        this.busy.set(false);
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  private showError(error: unknown): void {
    this.busy.set(false);
    this.errorMessage.set(
      error instanceof HttpErrorResponse && typeof error.error?.error === 'string'
        ? error.error.error
        : 'A pénztári kérés nem sikerült. Ellenőrizze a kapcsolatot és próbálja újra.',
    );
  }
}
