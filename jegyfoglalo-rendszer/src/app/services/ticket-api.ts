import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import {
  CustomerDetails,
  PurchaseResponse,
  ReservationResponse,
  Screening,
  ScreeningSeatMap,
  StripeCheckoutResponse,
  StripeConfirmationResponse,
} from '../models/public-booking';
import { AdminOverview } from '../models/admin';
import { CashierOverview, CashierReservationDetails } from '../models/cashier';

type AdminCollection = 'venues' | 'halls' | 'sectors' | 'movies' | 'screenings' | 'users';

@Injectable({ providedIn: 'root' })
export class TicketApi {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api';

  getScreenings(): Observable<Screening[]> {
    return this.http.get<Screening[]>(`${this.apiUrl}/screenings`);
  }

  getSeats(screeningId: number): Observable<ScreeningSeatMap> {
    return this.http.get<ScreeningSeatMap>(`${this.apiUrl}/screenings/${screeningId}/seats`);
  }

  reserve(
    screeningId: number,
    seatIds: number[],
    customer: CustomerDetails,
  ): Observable<ReservationResponse> {
    return this.http.post<ReservationResponse>(`${this.apiUrl}/reservations`, {
      screeningId,
      seatIds,
      ...customer,
    });
  }

  purchase(
    screeningId: number,
    seatIds: number[],
    customer: CustomerDetails,
  ): Observable<StripeCheckoutResponse> {
    return this.http.post<StripeCheckoutResponse>(`${this.apiUrl}/purchases`, {
      screeningId,
      seatIds,
      ...customer,
    });
  }

  confirmStripeCheckout(sessionId: string): Observable<StripeConfirmationResponse> {
    return this.http.get<StripeConfirmationResponse>(
      `${this.apiUrl}/payments/stripe/confirm?session_id=${encodeURIComponent(sessionId)}`,
    );
  }

  cancelStripeCheckout(sessionId: string): Observable<StripeConfirmationResponse> {
    return this.http.post<StripeConfirmationResponse>(`${this.apiUrl}/payments/stripe/cancel`, {
      sessionId,
    });
  }

  getAdminOverview(): Observable<AdminOverview> {
    return this.http.get<AdminOverview>(`${this.apiUrl}/admin`);
  }

  createAdminEntity<T>(collection: AdminCollection, value: unknown): Observable<T> {
    return this.http.post<T>(`${this.apiUrl}/admin/${collection}`, value);
  }

  updateAdminEntity<T>(collection: AdminCollection, id: number, value: unknown): Observable<T> {
    return this.http.patch<T>(`${this.apiUrl}/admin/${collection}/${id}`, value);
  }

  updateSectorPriceAndSeatPrices(
    screeningId: number,
    value: {
      basePrice: number;
      sectorPrices: Array<{ sectorId: number; amount: number | null }>;
      seatPrices: Array<{ seatId: number; amount: number | null }>;
    },
  ): Observable<{ updated: boolean }> {
    return this.http.patch<{ updated: boolean }>(
      `${this.apiUrl}/admin/screenings/${screeningId}/prices`,
      value,
    );
  }

  setSeatBlocked(
    screeningId: number,
    seatId: number,
    blocked: boolean,
  ): Observable<{ seatId: number; status: string }> {
    return this.http.patch<{ seatId: number; status: string }>(
      `${this.apiUrl}/admin/screenings/${screeningId}/seats/${seatId}`,
      { blocked },
    );
  }

  getCashierOverview(): Observable<CashierOverview> {
    return this.http.get<CashierOverview>(`${this.apiUrl}/cashier`);
  }

  createCashierReservation(
    screeningId: number,
    seatIds: number[],
    customer: CustomerDetails,
  ): Observable<ReservationResponse> {
    return this.http.post<ReservationResponse>(`${this.apiUrl}/cashier/reservations`, {
      screeningId,
      seatIds,
      ...customer,
    });
  }

  sellAtCashier(
    screeningId: number,
    seatIds: number[],
    customer: CustomerDetails,
    paymentMethod: 'cash' | 'card',
  ): Observable<PurchaseResponse> {
    return this.http.post<PurchaseResponse>(`${this.apiUrl}/cashier/sales`, {
      screeningId,
      seatIds,
      ...customer,
      paymentMethod,
    });
  }

  getCashierReservation(code: string): Observable<CashierReservationDetails> {
    return this.http.get<CashierReservationDetails>(
      `${this.apiUrl}/cashier/reservations?code=${encodeURIComponent(code)}`,
    );
  }

  issueCashierReservation(
    reservationId: number,
    paymentMethod: 'cash' | 'card',
  ): Observable<PurchaseResponse> {
    return this.http.post<PurchaseResponse>(
      `${this.apiUrl}/cashier/reservations/${reservationId}/issue`,
      { paymentMethod },
    );
  }
}
