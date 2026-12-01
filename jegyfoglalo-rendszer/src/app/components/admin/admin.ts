import { CommonModule } from '@angular/common';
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
import { Observable } from 'rxjs';
import {
  AdminHall,
  AdminMovie,
  AdminOverview,
  AdminScreening,
  AdminSector,
  AdminUser,
  AdminVenue,
} from '../../models/admin';
import { Seat } from '../../models/public-booking';
import { TicketApi } from '../../services/ticket-api';

@Component({
  selector: 'app-admin',
  imports: [CommonModule, FormsModule],
  templateUrl: './admin.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminComponent implements OnInit {
  private readonly ticketApi = inject(TicketApi);

  protected readonly dashboard = signal<AdminOverview | null>(null);
  protected readonly selectedScreeningId = signal<number | null>(null);
  protected readonly seatMap = signal<Seat[]>([]);
  protected readonly errorMessage = signal('');
  protected readonly successMessage = signal('');
  protected readonly selectedSeat = signal<Seat | null>(null);
  protected readonly busy = signal(false);

  protected readonly screenings = computed(() => this.dashboard()?.screenings ?? []);
  protected readonly activeReservations = computed(
    () => this.dashboard()?.reservations.filter((item) => item.status === 'active').length ?? 0,
  );
  protected readonly totalRevenue = computed(
    () => this.dashboard()?.sales.reduce((total, sale) => total + sale.totalAmount, 0) ?? 0,
  );
  protected readonly soldTickets = computed(
    () => this.dashboard()?.sales.reduce((total, sale) => total + sale.ticketCount, 0) ?? 0,
  );
  protected get visibleReservations() {
    return (this.dashboard()?.reservations ?? []).filter((item) => this.matchesFilters(item));
  }
  protected get visibleSales() {
    return (this.dashboard()?.sales ?? []).filter((item) => this.matchesFilters(item));
  }
  protected get filteredRevenue(): number {
    return this.visibleSales.reduce((total, sale) => total + sale.totalAmount, 0);
  }

  protected editingVenueId = 0;
  protected venueForm = { name: '', city: '', address: '' };
  protected editingHallId = 0;
  protected hallForm = { venueId: 0, name: '', rows: 6, seatsPerRow: 8 };
  protected sectorForm: {
    hallId: number;
    name: string;
    rowFrom: number | null;
    rowTo: number | null;
    priceCategory: string;
  } = { hallId: 0, name: '', rowFrom: null, rowTo: null, priceCategory: 'standard' };
  protected editingMovieId = 0;
  protected movieForm: Omit<AdminMovie, 'id'> = {
    title: '',
    type: 'film',
    description: '',
    durationMinutes: 90,
    posterUrl: '',
    active: true,
  };
  protected editingScreeningId = 0;
  protected screeningForm = {
    movieId: 0,
    hallId: 0,
    startsAt: '',
    basePrice: 1800,
    active: true,
  };
  protected editingUserId = 0;
  protected userForm = {
    name: '',
    email: '',
    role: 'cashier' as 'admin' | 'cashier' | 'visitor',
    password: '',
    active: true,
  };
  protected basePriceInput = '';
  protected selectedSectorId = 0;
  protected sectorPriceInput = '';
  protected selectedSeatId = 0;
  protected seatPriceInput = '';
  protected dateFrom = '';
  protected dateTo = '';
  protected venueFilterId = 0;
  protected screeningFilterId = 0;

  protected readonly activeScreening = computed(
    () => this.screenings().find((item) => item.id === this.selectedScreeningId()) ?? null,
  );
  protected readonly activeHallSectors = computed(() => {
    const hallId = this.activeScreening()?.hallId;
    return this.dashboard()?.sectors.filter((sector) => sector.hallId === hallId) ?? [];
  });
  ngOnInit(): void {
    this.refresh();
  }

  protected refresh(): void {
    this.ticketApi.getAdminOverview().subscribe({
      next: (overview) => {
        this.dashboard.set(overview);
        const selected = overview.screenings.find(
          (item) => item.id === this.selectedScreeningId() && item.active,
        );
        const firstActive = overview.screenings.find((item) => item.active);
        if (!selected && firstActive) {
          this.selectScreening(firstActive.id);
        } else if (selected) {
          this.loadSeatMap(selected.id);
        }
      },
      error: (error: unknown) => this.errorMessage.set(this.describeError(error)),
    });
  }

  protected selectVenue(id: number): void {
    this.editingVenueId = id;
    const venue = this.dashboard()?.venues.find((item) => item.id === id);
    this.venueForm = venue
      ? { name: venue.name, city: venue.city, address: venue.address }
      : { name: '', city: '', address: '' };
  }

  protected saveVenue(): void {
    const request = this.editingVenueId
      ? this.ticketApi.updateAdminEntity<AdminVenue>('venues', this.editingVenueId, this.venueForm)
      : this.ticketApi.createAdminEntity<AdminVenue>('venues', this.venueForm);
    this.execute(request, 'A helyszín adatai mentve.', (venue) => {
      this.editingVenueId = venue.id;
    });
  }

  protected selectHall(id: number): void {
    this.editingHallId = id;
    const hall = this.dashboard()?.halls.find((item) => item.id === id);
    this.hallForm = hall
      ? { venueId: hall.venueId, name: hall.name, rows: hall.rows, seatsPerRow: hall.seatsPerRow }
      : {
          venueId: this.dashboard()?.venues[0]?.id ?? 0,
          name: '',
          rows: 6,
          seatsPerRow: 8,
        };
  }

  protected saveHall(): void {
    const request = this.editingHallId
      ? this.ticketApi.updateAdminEntity<AdminHall>('halls', this.editingHallId, this.hallForm)
      : this.ticketApi.createAdminEntity<AdminHall>('halls', this.hallForm);
    this.execute(request, 'A terem adatai mentve.', (hall) => {
      this.editingHallId = hall.id;
    });
  }

  protected saveSector(sector?: AdminSector): void {
    const request = sector
      ? this.ticketApi.updateAdminEntity<AdminSector>('sectors', sector.id, { ...sector })
      : this.ticketApi.createAdminEntity<AdminSector>('sectors', this.sectorForm);
    this.execute(request, 'A szektor elrendezése mentve.');
  }

  protected selectMovie(id: number): void {
    this.editingMovieId = id;
    const movie = this.dashboard()?.movies.find((item) => item.id === id);
    this.movieForm = movie
      ? {
          title: movie.title,
          type: movie.type,
          description: movie.description,
          durationMinutes: movie.durationMinutes,
          posterUrl: movie.posterUrl,
          active: movie.active,
        }
      : {
          title: '',
          type: 'film',
          description: '',
          durationMinutes: 90,
          posterUrl: '',
          active: true,
        };
  }

  protected readPoster(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    if (!file) {
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      this.errorMessage.set('Csak PNG, JPEG, WebP vagy GIF plakát tölthető fel.');
      return;
    }
    if (file.size > 4_000_000) {
      this.errorMessage.set('A plakát legfeljebb 4 MB méretű lehet.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        this.movieForm = { ...this.movieForm, posterUrl: reader.result };
        this.errorMessage.set('');
      }
    };
    reader.onerror = () => this.errorMessage.set('A plakátfájlt nem sikerült beolvasni.');
    reader.readAsDataURL(file);
  }

  protected saveMovie(): void {
    const request = this.editingMovieId
      ? this.ticketApi.updateAdminEntity<AdminMovie>('movies', this.editingMovieId, this.movieForm)
      : this.ticketApi.createAdminEntity<AdminMovie>('movies', this.movieForm);
    this.execute(request, 'Az előadás adatai mentve.', (movie) => {
      this.editingMovieId = movie.id;
    });
  }

  protected selectScreening(id: number): void {
    this.selectedScreeningId.set(id || null);
    this.selectedSectorId = 0;
    this.sectorPriceInput = '';
    this.selectedSeatId = 0;
    this.seatPriceInput = '';
    this.editingScreeningId = id;
    const screening = this.dashboard()?.screenings.find((item) => item.id === id);
    this.screeningForm = screening
      ? {
          movieId: screening.movieId,
          hallId: screening.hallId,
          startsAt: screening.startsAt,
          basePrice: screening.basePrice,
          active: screening.active,
        }
      : {
          movieId: this.dashboard()?.movies[0]?.id ?? 0,
          hallId: this.dashboard()?.halls[0]?.id ?? 0,
          startsAt: '',
          basePrice: 1800,
          active: true,
        };
    this.basePriceInput = String(this.screeningForm.basePrice);
    if (id) {
      this.loadSeatMap(id);
    } else {
      this.seatMap.set([]);
      this.selectedSeat.set(null);
    }
  }

  protected saveScreening(): void {
    const request = this.editingScreeningId
      ? this.ticketApi.updateAdminEntity<AdminScreening>(
          'screenings',
          this.editingScreeningId,
          this.screeningForm,
        )
      : this.ticketApi.createAdminEntity<AdminScreening>('screenings', this.screeningForm);
    this.execute(request, 'Az időpont adatai mentve.', (screening) => {
      this.selectScreening(screening.id);
    });
  }

  protected selectPricingSector(id: number): void {
    this.selectedSectorId = id;
    const price = this.dashboard()?.sectorPrices.find(
      (item) => item.screeningId === this.selectedScreeningId() && item.sectorId === id,
    );
    this.sectorPriceInput = price ? String(price.amount) : '';
  }

  protected selectPricingSeat(id: number): void {
    this.selectedSeatId = id;
    const seat = this.seatMap().find((item) => item.id === id);
    this.selectedSeat.set(seat ?? null);
    const configuredPrice = this.dashboard()?.seats.find((item) => item.id === id)?.price;
    this.seatPriceInput = configuredPrice === undefined ? '' : String(configuredPrice);
  }

  protected savePricing(): void {
    const screeningId = this.selectedScreeningId();
    if (screeningId === null || !this.isPrice(this.basePriceInput)) {
      this.errorMessage.set('Adjon meg érvényes, nemnegatív alapárat.');
      return;
    }
    const sectorPrices = this.selectedSectorId
      ? [
          {
            sectorId: this.selectedSectorId,
            amount: this.sectorPriceInput === '' ? null : Number(this.sectorPriceInput),
          },
        ]
      : [];
    const seatPrices = this.selectedSeatId
      ? [
          {
            seatId: this.selectedSeatId,
            amount: this.seatPriceInput === '' ? null : Number(this.seatPriceInput),
          },
        ]
      : [];
    if (
      (this.sectorPriceInput !== '' && !this.isPrice(this.sectorPriceInput)) ||
      (this.seatPriceInput !== '' && !this.isPrice(this.seatPriceInput))
    ) {
      this.errorMessage.set('A szektor- és székár nemnegatív egész szám kell legyen.');
      return;
    }
    this.execute(
      this.ticketApi.updateSectorPriceAndSeatPrices(screeningId, {
        basePrice: Number(this.basePriceInput),
        sectorPrices,
        seatPrices,
      }),
      'Az előadás árai mentve.',
    );
  }

  protected toggleSeat(seat: Seat): void {
    const screeningId = this.selectedScreeningId();
    if (screeningId === null || (seat.status !== 'free' && seat.status !== 'blocked')) {
      return;
    }
    this.execute(
      this.ticketApi.setSeatBlocked(screeningId, seat.id, seat.status !== 'blocked'),
      seat.status === 'blocked' ? 'A szék ismét elérhető.' : 'A szék letiltva.',
    );
  }

  protected selectUser(id: number): void {
    this.editingUserId = id;
    const user = this.dashboard()?.users.find((item) => item.id === id);
    this.userForm = user
      ? {
          name: user.name,
          email: user.email,
          role: user.role,
          password: '',
          active: user.active,
        }
      : { name: '', email: '', role: 'cashier', password: '', active: true };
  }

  protected saveUser(): void {
    const request = this.editingUserId
      ? this.ticketApi.updateAdminEntity<AdminUser>('users', this.editingUserId, this.userForm)
      : this.ticketApi.createAdminEntity<AdminUser>('users', this.userForm);
    this.execute(request, 'A felhasználói fiók mentve.', (user) => {
      this.editingUserId = user.id;
      this.userForm.password = '';
    });
  }

  protected channelName(channel: string): string {
    return channel === 'cashier' ? 'Pénztár' : 'Online';
  }

  private loadSeatMap(screeningId: number): void {
    this.ticketApi.getSeats(screeningId).subscribe({
      next: (result) => {
        this.seatMap.set(result.seats);
        this.selectedSeat.set(null);
      },
      error: (error: unknown) => {
        this.seatMap.set([]);
        this.errorMessage.set(this.describeError(error));
      },
    });
  }

  private matchesFilters(item: {
    createdAt: string;
    venueId: number;
    screeningId: number;
  }): boolean {
    const date = item.createdAt.slice(0, 10);
    return (
      (!this.dateFrom || date >= this.dateFrom) &&
      (!this.dateTo || date <= this.dateTo) &&
      (!this.venueFilterId || item.venueId === this.venueFilterId) &&
      (!this.screeningFilterId || item.screeningId === this.screeningFilterId)
    );
  }

  private isPrice(value: string): boolean {
    return value !== '' && Number.isInteger(Number(value)) && Number(value) >= 0;
  }

  private execute<T>(request: Observable<T>, message: string, onSaved?: (value: T) => void): void {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.errorMessage.set('');
    this.successMessage.set('');
    request.subscribe({
      next: (value) => {
        onSaved?.(value);
        this.successMessage.set(message);
        this.busy.set(false);
        this.refresh();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.errorMessage.set(this.describeError(error));
        this.refresh();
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
