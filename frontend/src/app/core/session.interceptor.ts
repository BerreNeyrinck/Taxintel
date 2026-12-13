import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { tap } from 'rxjs';
import { DriverService } from './driver.service';

/** Requests that need a signed-in driver: the Express API and the AI service (both check the same JWT cookie). */
const PROTECTED = ['/api/', '/ai/'];

/** Back to the login page when the session has expired. (A 401 while signing in is just a wrong password.) */
export const sessionInterceptor: HttpInterceptorFn = (req, next) => {
  if (!PROTECTED.some((prefix) => req.url.startsWith(prefix)) || req.url.startsWith('/api/auth/')) return next(req);
  const driver = inject(DriverService);
  const router = inject(Router);
  return next(req).pipe(
    tap({
      error: (error: HttpErrorResponse) => {
        if (error.status !== 401) return;
        driver.sessionEnded();
        router.navigateByUrl('/login');
      },
    }),
  );
};
