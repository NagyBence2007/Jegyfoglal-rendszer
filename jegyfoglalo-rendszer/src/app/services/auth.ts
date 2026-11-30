import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { catchError, finalize, map, Observable, of, shareReplay, tap } from 'rxjs';
import { AuthResponse, AuthUser } from '../models/auth';

const sessionStorageKey = 'vigado.staff-session';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly tokenState = signal<string | null>(null);
  private readonly userState = signal<AuthUser | null>(null);
  private validatedToken: string | null = null;
  private restoreRequest: Observable<AuthUser | null> | null = null;

  readonly accessToken = this.tokenState.asReadonly();
  readonly user = this.userState.asReadonly();

  constructor() {
    const stored = this.readStoredSession();
    this.tokenState.set(stored?.token ?? null);
    this.userState.set(stored?.user ?? null);
  }

  login(email: string, password: string): Observable<AuthUser> {
    return this.http.post<AuthResponse>('/api/auth/login', { email, password }).pipe(
      tap((response) => this.setAuthenticated(response.token, response.user)),
      map((response) => response.user),
    );
  }

  restoreSession(): Observable<AuthUser | null> {
    const token = this.tokenState();
    if (!token) {
      return of(null);
    }
    if (this.validatedToken === token) {
      return of(this.userState());
    }
    if (this.restoreRequest) {
      return this.restoreRequest;
    }

    this.restoreRequest = this.http.get<AuthUser>('/api/auth/me').pipe(
      tap((user) => {
        if (this.tokenState() === token) {
          this.setAuthenticated(token, user);
        }
      }),
      catchError(() => {
        if (this.tokenState() === token) {
          this.logout();
        }
        return of(null);
      }),
      finalize(() => {
        this.restoreRequest = null;
      }),
      shareReplay(1),
    );
    return this.restoreRequest;
  }

  logout(): void {
    this.tokenState.set(null);
    this.userState.set(null);
    this.validatedToken = null;
    this.restoreRequest = null;
    sessionStorage.removeItem(sessionStorageKey);
  }

  private setAuthenticated(token: string, user: AuthUser): void {
    this.tokenState.set(token);
    this.userState.set(user);
    this.validatedToken = token;
    sessionStorage.setItem(sessionStorageKey, JSON.stringify({ token, user }));
  }

  private readStoredSession(): { token: string; user: AuthUser } | null {
    const value = sessionStorage.getItem(sessionStorageKey);
    if (!value) {
      return null;
    }
    try {
      const session: unknown = JSON.parse(value);
      if (
        typeof session === 'object' &&
        session !== null &&
        'token' in session &&
        typeof session.token === 'string' &&
        'user' in session &&
        this.isAuthUser(session.user)
      ) {
        return { token: session.token, user: session.user };
      }
    } catch {
      sessionStorage.removeItem(sessionStorageKey);
      return null;
    }
    sessionStorage.removeItem(sessionStorageKey);
    return null;
  }

  private isAuthUser(value: unknown): value is AuthUser {
    if (typeof value !== 'object' || value === null) {
      return false;
    }
    return (
      'id' in value &&
      typeof value.id === 'number' &&
      'name' in value &&
      typeof value.name === 'string' &&
      'email' in value &&
      typeof value.email === 'string' &&
      'role' in value &&
      (value.role === 'admin' || value.role === 'cashier') &&
      'active' in value &&
      typeof value.active === 'boolean'
    );
  }
}
