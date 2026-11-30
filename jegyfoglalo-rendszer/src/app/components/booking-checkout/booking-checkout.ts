import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CheckoutConfirmation, CustomerDetails, Seat } from '../../models/public-booking';

@Component({
  selector: 'app-booking-checkout',
  imports: [FormsModule],
  templateUrl: './booking-checkout.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BookingCheckoutComponent {
  readonly selectedSeats = input<Seat[]>([]);
  readonly confirmation = input<CheckoutConfirmation | null>(null);
  readonly busy = input(false);
  readonly errorMessage = input('');
  readonly reservationRequest = output<CustomerDetails>();
  readonly purchaseRequest = output<CustomerDetails>();

  protected customerName = '';
  protected customerEmail = '';

  protected readonly total = computed(() =>
    this.selectedSeats().reduce((sum, seat) => sum + seat.price, 0),
  );

  protected submitReservation(): void {
    this.reservationRequest.emit(this.customerDetails());
  }

  protected submitPurchase(): void {
    this.purchaseRequest.emit(this.customerDetails());
  }

  protected seatLabels(seats: Seat[]): string {
    return seats.map((seat) => seat.label).join(', ');
  }

  protected formatDateTime(value: string): string {
    return new Date(value).toLocaleString('hu-HU', {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
  }

  protected formatPrice(price: number): string {
    return `${price.toLocaleString('hu-HU')} Ft`;
  }

  private customerDetails(): CustomerDetails {
    return {
      customerName: this.customerName.trim(),
      customerEmail: this.customerEmail.trim(),
    };
  }
}
