/**
 * Compiled by check-min-angular.mjs with `ngc` of the oldest supported Angular: it must compile
 * cleanly. Use the whole public API of the main entry point here. The `@ts-expect-error` lines
 * prove that the library types are really checked: an unused one is an error too.
 */
import {
  HttpClient,
  HttpContext,
  HttpHeaders,
  HttpRequest,
  HttpResponse,
} from '@angular/common/http';
import { Injectable, NgModule, inject } from '@angular/core';
import {
  NG_HTTP_CACHING_BROADCAST_CHANNEL,
  NG_HTTP_CACHING_CONFIG,
  NG_HTTP_CACHING_CONTEXT,
  NG_HTTP_CACHING_DAY_IN_MS,
  NG_HTTP_CACHING_HOUR_IN_MS,
  NG_HTTP_CACHING_KEY_PREFIX,
  NG_HTTP_CACHING_MINUTE_IN_MS,
  NG_HTTP_CACHING_MONTH_IN_MS,
  NG_HTTP_CACHING_NG_SIMPLE_STATE_CONFIG,
  NG_HTTP_CACHING_SECOND_IN_MS,
  NG_HTTP_CACHING_WEEK_IN_MS,
  NG_HTTP_CACHING_YEAR_IN_MS,
  NgHttpCachingBroadcastStorage,
  NgHttpCachingBroadcastStorageOptions,
  NgHttpCachingBrowserStorage,
  NgHttpCachingBrowserStorageOptions,
  NgHttpCachingCacheHit,
  NgHttpCachingConfig,
  NgHttpCachingConfigDefault,
  NgHttpCachingContext,
  NgHttpCachingDefaultConfig,
  NgHttpCachingEntry,
  NgHttpCachingHeaders,
  NgHttpCachingHeadersList,
  NgHttpCachingInMemoryWebStorage,
  NgHttpCachingInterceptorService,
  NgHttpCachingInvalidation,
  NgHttpCachingLocalStorage,
  NgHttpCachingMemoryStorage,
  NgHttpCachingModule,
  NgHttpCachingMutationStrategy,
  NgHttpCachingNgSimpleState,
  NgHttpCachingNgSimpleStateAdapterConfig,
  NgHttpCachingNgSimpleStateSentinel,
  NgHttpCachingQuotaStrategy,
  NgHttpCachingResponseSerializer,
  NgHttpCachingService,
  NgHttpCachingSessionStorage,
  NgHttpCachingStorageEntry,
  NgHttpCachingStorageInterface,
  NgHttpCachingStrategy,
  NgHttpCachingWebStorageKind,
  checkCacheHeaders,
  deserializeRequest,
  deserializeResponse,
  getAgeSeconds,
  getExpiresDeadline,
  getWebStorage,
  isQuotaExceededError,
  ngHttpCachingInterceptor,
  provideNgHttpCaching,
  serializeRequest,
  serializeResponse,
  withNgHttpCachingBroadcastStorage,
  withNgHttpCachingContext,
  withNgHttpCachingLocalStorage,
  withNgHttpCachingMemoryStorage,
  withNgHttpCachingSessionStorage,
} from 'ng-http-caching';
interface User {
  id: number;
}

class CustomStorage implements NgHttpCachingStorageInterface {
  private readonly map = new Map<string, NgHttpCachingEntry>();
  get size(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  delete(key: string): boolean {
    return this.map.delete(key);
  }
  forEach<K = any, T = any>(callbackfn: (value: NgHttpCachingEntry<K, T>, key: string) => void) {
    this.map.forEach(callbackfn);
  }
  get<K = any, T = any>(key: string): Readonly<NgHttpCachingEntry<K, T>> | undefined {
    return this.map.get(key);
  }
  has(key: string): boolean {
    return this.map.has(key);
  }
  set<K = any, T = any>(key: string, value: NgHttpCachingEntry<K, T>): void {
    this.map.set(key, value);
  }
}

const serializer: NgHttpCachingResponseSerializer = (body) => body;
const quota: NgHttpCachingQuotaStrategy = 'evict-oldest';
const browserOptions: NgHttpCachingBrowserStorageOptions = {
  onQuotaExceeded: quota,
  maxQuotaRetry: 5,
  keyPrefix: NG_HTTP_CACHING_KEY_PREFIX,
};
const broadcastOptions: NgHttpCachingBroadcastStorageOptions = {
  channel: NG_HTTP_CACHING_BROADCAST_CHANNEL,
};
const kind: NgHttpCachingWebStorageKind = 'sessionStorage';

const config: NgHttpCachingConfig = {
  store: withNgHttpCachingMemoryStorage(),
  lifetime: NG_HTTP_CACHING_SECOND_IN_MS + NG_HTTP_CACHING_MINUTE_IN_MS,
  maxSize: 100,
  allowedMethod: ['GET', 'HEAD'],
  cacheStrategy: NgHttpCachingStrategy.ALLOW_ALL,
  version: '1',
  checkResponseHeaders: true,
  slidingExpiration: true,
  staleTime: NG_HTTP_CACHING_HOUR_IN_MS,
  conditionalRevalidation: true,
  mutationInvalidation: NgHttpCachingInvalidation.STALE,
  keepInFlight: (req) => req.method === 'GET',
  isStale: (entry) => entry.addedTime < Date.now() - NG_HTTP_CACHING_DAY_IN_MS,
  isExpired: (entry) => entry.addedTime < Date.now() - NG_HTTP_CACHING_WEEK_IN_MS,
  isCacheable: (req) => req.urlWithParams.startsWith('/api'),
  getKey: (req) => req.urlWithParams,
  isValid: (entry) => entry.response.status === 200,
  clearCacheOnMutation: NgHttpCachingMutationStrategy.COLLECTION,
  responseSerializer: serializer,
};

const configs: NgHttpCachingConfig[] = [
  { store: withNgHttpCachingLocalStorage(browserOptions) },
  { store: withNgHttpCachingSessionStorage(browserOptions) },
  { store: withNgHttpCachingBroadcastStorage(broadcastOptions) },
  { store: () => new CustomStorage(), clearCacheOnMutation: (req) => req.method === 'POST' },
  { store: new NgHttpCachingLocalStorage(), lifetime: NG_HTTP_CACHING_MONTH_IN_MS },
  { store: new NgHttpCachingSessionStorage(), lifetime: NG_HTTP_CACHING_YEAR_IN_MS },
  { store: new NgHttpCachingBroadcastStorage(), keepInFlight: true },
  { store: new NgHttpCachingBrowserStorage(new NgHttpCachingInMemoryWebStorage()) },
  { store: new NgHttpCachingBrowserStorage(getWebStorage(kind)) },
  { store: new NgHttpCachingMemoryStorage() },
  { store: new NgHttpCachingNgSimpleStateSentinel(CustomStorage, { storeName: 'cache' }) },
];

const defaults: Readonly<NgHttpCachingDefaultConfig> = NgHttpCachingConfigDefault;
const simpleStateConfig: NgHttpCachingNgSimpleStateAdapterConfig = { storeName: 'cache' };
const simpleState: NgHttpCachingNgSimpleState<string, User> = { entries: {} };
const headers: string[] = [NgHttpCachingHeaders.ALLOW_CACHE, ...NgHttpCachingHeadersList];

@NgModule({
  imports: [NgHttpCachingModule.forRoot(config)],
  providers: [
    provideNgHttpCaching(config),
    { provide: NG_HTTP_CACHING_CONFIG, useValue: configs[0] },
    { provide: NG_HTTP_CACHING_NG_SIMPLE_STATE_CONFIG, useValue: simpleStateConfig },
  ],
})
export class AppModule {}

@Injectable({ providedIn: 'root' })
export class UserService {
  private readonly http = inject(HttpClient);
  private readonly cache = inject(NgHttpCachingService);
  private readonly interceptor = inject(NgHttpCachingInterceptorService);

  load(): void {
    const context: NgHttpCachingContext = { isCacheable: () => true, keepInFlight: false };
    this.http.get<User>('/api/user', {
      context: withNgHttpCachingContext(context, new HttpContext()),
      headers: new HttpHeaders({ [NgHttpCachingHeaders.TAG]: 'user' }),
    });

    const req = new HttpRequest<null>('GET', '/api/user');
    const hit: NgHttpCachingCacheHit<User> | undefined = this.cache.getFromCacheWithState<
      null,
      User
    >(req);
    const user: User | undefined =
      this.cache.getFromCache<null, User>(req)?.body ?? hit?.response.body ?? undefined;
    const entry: NgHttpCachingEntry<null, User> | undefined = this.cache
      .getStore()
      .get(this.cache.getKey(req));
    this.cache.addToCache(req, new HttpResponse<User>({ body: user }));
    this.cache.clearCacheByTag('user');
    this.cache.invalidateCacheByRegex(/user/);
    if (entry && this.cache.isExpired(entry)) {
      this.cache.clearCache();
    }
    const fresh: boolean | number = checkCacheHeaders(new HttpHeaders());
    const age: number = getAgeSeconds(new HttpHeaders());
    const deadline: number | undefined = getExpiresDeadline(new HttpHeaders());
    const stored: NgHttpCachingStorageEntry = {
      url: '/api/user',
      request: serializeRequest(req),
      response: serializeResponse(new HttpResponse<User>()),
      addedTime: Date.now(),
      version: defaults.version,
    };
    const restored: HttpRequest<null> = deserializeRequest<null>(stored.request);
    const response: HttpResponse<User> = deserializeResponse<User>(stored.response);
    const quota: boolean = isQuotaExceededError(new Error());
    void [this.interceptor, fresh, age, deadline, restored, response, quota, simpleState];
    void [headers, NG_HTTP_CACHING_CONTEXT, ngHttpCachingInterceptor];

    // @ts-expect-error a lifetime is a number of milliseconds
    provideNgHttpCaching({ lifetime: '1h' });
    // @ts-expect-error a store must implement the whole storage interface
    provideNgHttpCaching({ store: new Map<string, string>() });
    // @ts-expect-error the response of a cache hit is typed
    const wrong: NgHttpCachingCacheHit<string> = this.cache.getFromCacheWithState<null, User>(req)!;
    void wrong;
  }
}
