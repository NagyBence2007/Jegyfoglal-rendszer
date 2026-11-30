import { Screening } from './public-booking';

export interface AdminVenue {
  id: number;
  name: string;
  city: string;
  address: string;
}

export interface AdminHall {
  id: number;
  venueId: number;
  name: string;
  rows: number;
  seatsPerRow: number;
}

export interface AdminSector {
  id: number;
  hallId: number;
  name: string;
  rowFrom: number;
  rowTo: number;
  priceCategory: string;
}

export interface AdminMovie {
  id: number;
  title: string;
  type: string;
  description: string;
  durationMinutes: number;
  posterUrl: string;
  active: boolean;
}

export interface AdminScreening extends Screening {
  active: boolean;
  hallId: number;
  venueId: number;
  basePrice: number;
}

export interface AdminUser {
  id: number;
  name: string;
  email: string;
  role: 'admin' | 'cashier' | 'visitor';
  active: boolean;
}

export interface AdminReservation {
  reservationId: number;
  screeningId: number;
  reservationCode: string;
  title: string;
  venueName: string;
  venueId: number;
  hallName: string;
  startsAt: string;
  seats: string[];
  status: string;
  channel: string;
  createdAt: string;
}

export interface AdminSale {
  orderId: number;
  screeningId: number;
  title: string;
  venueName: string;
  venueId: number;
  hallName: string;
  startsAt: string;
  seats: string[];
  ticketCount: number;
  totalAmount: number;
  channel: string;
  createdAt: string;
}

export interface AdminOverview {
  venues: AdminVenue[];
  halls: AdminHall[];
  sectors: AdminSector[];
  movies: AdminMovie[];
  screenings: AdminScreening[];
  seats: Array<{ id: number; screeningId: number; price?: number }>;
  sectorPrices: Array<{ screeningId: number; sectorId: number; amount: number }>;
  reservations: AdminReservation[];
  sales: AdminSale[];
  users: AdminUser[];
}
