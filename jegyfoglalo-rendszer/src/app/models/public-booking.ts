export interface Screening {
  id: number;
  startsAt: string;
  movieId: number;
  title: string;
  type: string;
  description: string;
  durationMinutes: number;
  posterUrl: string;
  venueName: string;
  venueCity: string;
  venueAddress: string;
  hallName: string;
}

export type SeatStatus = 'free' | 'reserved' | 'sold' | 'blocked';

export interface Seat {
  id: number;
  label: string;
  row: number;
  number: number;
  sectorId: number;
  sectorName: string;
  priceCategory: string;
  price: number;
  status: SeatStatus;
}

export interface ScreeningSeatMap {
  screening: Screening;
  seats: Seat[];
}

export interface CustomerDetails {
  customerName: string;
  customerEmail: string;
}

export interface ReservationResponse {
  reservation: {
    id: number;
    reservationCode: string;
    status: string;
  };
  screening: Screening;
  seats: Seat[];
}

export interface PurchaseResponse {
  order: {
    id: number;
    status: string;
  };
  payment: {
    paymentCode: string;
    status: string;
    message: string;
  };
  tickets: Array<{ ticketCode: string; seatId: number }>;
  totalAmount: number;
  screening: Screening;
  seats: Seat[];
  customerName: string;
  customerEmail: string | null;
}

export interface StripeCheckoutResponse {
  orderId: number;
  totalAmount: number;
  currency: string;
  sessionId: string;
  checkoutUrl: string;
}

export interface StripeConfirmationResponse {
  orderId: number;
  status: string;
  tickets: Array<{ ticketCode: string; seatId: number }>;
  totalAmount: number;
  seats: Seat[];
  screening: Screening;
}

export type CheckoutConfirmation =
  | {
      kind: 'reservation';
      reservationCode: string;
      screening: Screening;
      seats: Seat[];
    }
  | {
      kind: 'purchase';
      paymentStatus: string;
      paymentMessage: string;
      tickets: PurchaseResponse['tickets'];
      screening: Screening;
      seats: Seat[];
      totalAmount: number;
    };
