import { ChangeDetectionStrategy, Component } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth';

@Component({
  selector: 'app-navbar',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './navbar.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NavbarComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly formBuilder = inject(FormBuilder);
  protected readonly user = this.auth.user;
  protected readonly busy = signal(false);
  protected readonly errorMessage = signal('');
  protected readonly loginForm = this.formBuilder.nonNullable.group({
    email: [''],
    password: [''],
  });

  protected login(): void {
    if (this.loginForm.invalid || this.busy()) {
      return;
    }
    const { email, password } = this.loginForm.getRawValue();
    this.busy.set(true);
    this.errorMessage.set('');
    this.auth.login(email, password).subscribe({
      next: (user) => {
        this.busy.set(false);
        this.loginForm.reset();
        void this.router.navigateByUrl(user.role === 'admin' ? '/admin' : '/cashier');
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.errorMessage.set(
          error instanceof HttpErrorResponse && typeof error.error?.error === 'string'
            ? error.error.error
            : 'Nem sikerült bejelentkezni. Ellenőrizze a kapcsolatot és a belépési adatokat.',
        );
      },
    });
  }

  protected logout(): void {
    this.auth.logout();
    void this.router.navigateByUrl('/');
  }
}
