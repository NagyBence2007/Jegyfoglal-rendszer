import { CanActivateFn, Router } from '@angular/router';
import { inject } from '@angular/core';
import { map } from 'rxjs';
import { AuthService } from './auth';

export const staffRoleGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.restoreSession().pipe(
    map((user) => {
      const roles = route.data['roles'];
      if (user && Array.isArray(roles) && roles.includes(user.role)) {
        return true;
      }
      return router.createUrlTree(['/'], {
        queryParams: { login: 'required', returnUrl: state.url },
      });
    }),
  );
};
