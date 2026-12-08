/**
 * Compiled by check-min-angular.mjs with `ngc` of the oldest Angular of `ng-http-caching/cashew`:
 * it must compile cleanly. Use its whole public API here. The `@ts-expect-error` lines prove
 * that the types are really checked: an unused one is an error too.
 */
import { HttpClient, HttpRequest, HttpResponse } from '@angular/common/http';
import { Injectable, NgModule, inject } from '@angular/core';
import {
  CacheBucket,
  CacheContextKey,
  CacheStorageStrategy,
  ContextOptions,
  DefaultHttpCacheGuard,
  DefaultKeySerializer,
  HTTP_CACHE_CONFIG,
  HttpCacheConfig,
  HttpCacheGuard,
  HttpCacheInterceptor,
  HttpCacheInterceptorModule,
  HttpCacheManager,
  KeySerializer,
  provideHttpCache,
  provideHttpCacheLocalStorageStrategy,
  requestDataChanged,
  useHttpCacheLocalStorage,
  withCache,
  withConfig,
  withHttpCacheInterceptor,
  withLocalStorage,
  withSessionStorage,
} from 'ng-http-caching/cashew';

interface User {
  id: number;
}

const config: HttpCacheConfig = { strategy: 'explicit', mode: 'cache', ttl: 1 };

@NgModule({
  imports: [HttpCacheInterceptorModule.forRoot({ ttl: 1, skipInterceptorDeclaration: true })],
  providers: [
    provideHttpCache({ strategy: 'implicit' }, withLocalStorage(), withSessionStorage()),
    provideHttpCache(withConfig({ ttl: 1 }), provideHttpCacheLocalStorageStrategy()),
    useHttpCacheLocalStorage,
    { provide: KeySerializer, useClass: DefaultKeySerializer },
    { provide: HttpCacheGuard, useClass: DefaultHttpCacheGuard },
    { provide: HTTP_CACHE_CONFIG, useValue: config },
  ],
})
export class AppModule {}

@Injectable({ providedIn: 'root' })
export class UserService {
  private readonly http = inject(HttpClient);
  private readonly manager = inject(HttpCacheManager);
  private readonly interceptor = inject(HttpCacheInterceptor);

  load(): void {
    const bucket = new CacheBucket();
    const key: CacheContextKey = 'user';
    const storage: CacheStorageStrategy = 'memory';
    const options: ContextOptions = { cache: true, key, bucket, storage, ttl: 1 };
    this.http.get<User>('/api/user', { context: withCache(options) });

    const cached: HttpResponse<User> = this.manager.get<User>('user');
    this.manager.set('user', { id: 1 }, { ttl: 1, bucket, strategy: 'localStorage' });
    this.manager.delete(bucket, { deleteRequests: true });
    const changed: boolean = requestDataChanged(undefined, new HttpRequest('GET', '/api/user'));
    void [cached, changed, this.interceptor, withHttpCacheInterceptor()];

    // @ts-expect-error not a cashew storage
    withCache({ storage: 'indexedDB' });
    // @ts-expect-error a ttl is a number of milliseconds
    withConfig({ ttl: '1h' });
  }
}
