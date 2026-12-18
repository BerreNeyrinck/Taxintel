import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { authError } from '../auth/auth-error';
import { DriverService } from './driver.service';
import { sessionInterceptor } from './session.interceptor';

describe('sessionInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let navigate: jasmine.Spy;
  let ended: jasmine.Spy;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(withInterceptors([sessionInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    navigate = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    ended = spyOn(TestBed.inject(DriverService), 'sessionEnded');
  });
  afterEach(() => backend.verify());

  const fail = (url: string, status: number) => {
    http.get(url).subscribe({ error: () => {} });
    backend.expectOne(url).flush({ error: 'x' }, { status, statusText: 'x' });
  };

  for (const url of ['/api/events', '/api/favorites', '/ai/hotspots', '/ai/irail/stations']) {
    it(`sends the driver to the login page when ${url} says the session ended`, () => {
      fail(url, 401);
      expect(ended).toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledWith('/login');
    });
  }

  it('leaves a wrong password on the login page alone', () => {
    fail('/api/auth/login', 401);
    expect(navigate).not.toHaveBeenCalled();
    expect(ended).not.toHaveBeenCalled();
  });

  it('ignores other errors and other sites', () => {
    fail('/api/events', 500);
    fail('/ai/hotspots', 503);
    fail('https://tiles.example/1/2/3.png', 401);
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('authError', () => {
  const error = (code?: string) => ({ error: code ? { error: code } : null }) as never;

  it('maps every known backend error to its own message', () => {
    expect(authError(error('invalid_credentials'))).toBe('auth.error.credentials');
    expect(authError(error('email_taken'))).toBe('auth.error.taken');
    expect(authError(error('weak_password'))).toBe('auth.error.weak');
    expect(authError(error('too_many_attempts'))).toBe('auth.error.tooMany');
    expect(authError(error('invalid_token'))).toBe('auth.error.link');
  });

  it('falls back to a general message, also for odd codes', () => {
    expect(authError(error())).toBe('auth.error.other');
    expect(authError(error('server_error'))).toBe('auth.error.other');
    expect(authError(error('__proto__'))).toBe('auth.error.other');
    expect(authError(error('toString'))).toBe('auth.error.other');
  });
});
