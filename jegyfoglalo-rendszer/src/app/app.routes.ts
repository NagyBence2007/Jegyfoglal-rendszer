import { Routes } from '@angular/router';
import { staffRoleGuard } from './services/staff-role.guard';

export const routes: Routes = [
  {
    path: 'admin',
    loadComponent: () => import('./components/admin/admin').then((module) => module.AdminComponent),
    canActivate: [staffRoleGuard],
    data: { roles: ['admin'] },
  },
  {
    path: 'cashier',
    loadComponent: () =>
      import('./components/cashier/cashier').then((module) => module.CashierComponent),
    canActivate: [staffRoleGuard],
    data: { roles: ['admin', 'cashier'] },
  },
  { path: '**', redirectTo: '' },
];
