import { AdminHall, AdminMovie, AdminScreening, AdminVenue } from './admin';
import { Seat, Screening } from './public-booking';

export interface CashierOverview {
  venues: AdminVenue[];
  halls: AdminHall[];
  movies: AdminMovie[];
  screenings: AdminScreening[];
}

export interface CashierReservation {
  id: number;
  reservationCode: string;
  screeningId: number;
  customerName: string;
  customerEmail: string | null;
  status: string;
  channel: string;
  createdAt: string;
}

export interface CashierReservationDetails {
  reservation: CashierReservation;
  screening: Screening;
  seats: Seat[];
}
