export type StaffRole = 'admin' | 'cashier';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: StaffRole;
  active: boolean;
}

export interface AuthResponse {
  token: string;
  expiresIn: number;
  user: AuthUser;
}
