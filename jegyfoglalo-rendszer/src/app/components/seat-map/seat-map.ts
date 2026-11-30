import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Screening, Seat } from '../../models/public-booking';

interface SeatRow {
  number: number;
  label: string;
  seats: Seat[];
}

interface SeatSector {
  id: number;
  name: string;
  rows: SeatRow[];
}

@Component({
  selector: 'app-seat-map',
  templateUrl: './seat-map.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SeatMapComponent {
  readonly screening = input<Screening | null>(null);
  readonly seats = input<Seat[]>([]);
  readonly selectedSeatIds = input<number[]>([]);
  readonly selectedSeatIdsChange = output<number[]>();

  protected readonly sectors = computed(() => {
    const sectors = new Map<number, SeatSector>();
    for (const seat of this.seats()) {
      let sector = sectors.get(seat.sectorId);
      if (!sector) {
        sector = { id: seat.sectorId, name: seat.sectorName, rows: [] };
        sectors.set(seat.sectorId, sector);
      }

      let row = sector.rows.find((item) => item.number === seat.row);
      if (!row) {
        row = { number: seat.row, label: `${this.rowLabel(seat.row)} sor`, seats: [] };
        sector.rows.push(row);
      }
      row.seats.push(seat);
    }

    return Array.from(sectors.values());
  });

  protected isSelected(seat: Seat): boolean {
    return this.selectedSeatIds().includes(seat.id);
  }

  protected toggleSeat(seat: Seat): void {
    if (seat.status !== 'free') {
      return;
    }

    const selected = this.selectedSeatIds();
    const nextSelection = selected.includes(seat.id)
      ? selected.filter((id) => id !== seat.id)
      : [...selected, seat.id];
    this.selectedSeatIdsChange.emit(nextSelection);
  }

  protected seatClasses(seat: Seat): string {
    const base =
      'min-w-0 rounded-lg px-1 py-2 text-center transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]';

    if (this.isSelected(seat)) {
      return `${base} bg-vigado-green text-white ring-2 ring-[#111111]`;
    }

    switch (seat.status) {
      case 'reserved':
        return `${base} cursor-not-allowed border-2 border-vigado-burgundy bg-white text-vigado-burgundy`;
      case 'sold':
        return `${base} cursor-not-allowed bg-vigado-burgundy text-white`;
      case 'blocked':
        return `${base} cursor-not-allowed bg-vigado-gray text-[#111111]`;
      default:
        return `${base} border-2 border-vigado-green bg-white text-vigado-green hover:bg-vigado-green/10`;
    }
  }

  protected seatDescription(seat: Seat): string {
    if (this.isSelected(seat)) {
      return 'kiválasztva';
    }

    switch (seat.status) {
      case 'reserved':
        return 'foglalt';
      case 'sold':
        return 'eladott';
      case 'blocked':
        return 'letiltott';
      default:
        return 'szabad';
    }
  }

  protected formatPrice(price: number): string {
    return `${price.toLocaleString('hu-HU')} Ft`;
  }

  protected formatDateTime(value: string): string {
    return new Date(value).toLocaleString('hu-HU', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  private rowLabel(row: number): string {
    let label = '';
    let current = row;
    while (current > 0) {
      current -= 1;
      label = String.fromCharCode(65 + (current % 26)) + label;
      current = Math.floor(current / 26);
    }

    return label;
  }
}
