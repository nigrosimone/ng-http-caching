import {
  HTTP_INTERCEPTORS,
  HttpContext,
  HttpContextToken,
  HttpEvent,
  HttpHandler,
  HttpInterceptor,
  HttpInterceptorFn,
  HttpRequest,
  HttpResponse,
} from '@angular/common/http';
import { isPlatformServer } from '@angular/common';
import {
  EnvironmentInjector,
  EnvironmentProviders,
  Injectable,
  InjectionToken,
  ModuleWithProviders,
  NgModule,
  PLATFORM_ID,
  Provider,
  inject,
  makeEnvironmentProviders,
  runInInjectionContext,
} from '@angular/core';
import { EMPTY, Observable, of } from 'rxjs';
import {
  NG_HTTP_CACHING_CONFIG,
  NG_HTTP_CACHING_CONTEXT,
  NgHttpCachingConfig,
  NgHttpCachingEntry,
  NgHttpCachingHeaders,
  NgHttpCachingLocalStorage,
  NgHttpCachingMemoryStorage,
  NgHttpCachingService,
  NgHttpCachingSessionStorage,
  NgHttpCachingStorageInterface,
  getWebStorage,
  ngHttpCachingInterceptor,
} from 'ng-http-caching';

/*
 * A subset of the `@ngneat/cashew` API on top of `NgHttpCachingService`, so that an
 * application can move from cashew by changing only the import path.
 */

export interface HttpCacheConfig {
  strategy: 'implicit' | 'explicit';
  mode: 'stateManagement' | 'cache';
  ttl: number;
  responseSerializer?: (value: any) => any;
}

const defaultConfig: HttpCacheConfig = {
  strategy: 'explicit',
  mode: 'cache',
  ttl: 3_600_000,
};

export const HTTP_CACHE_CONFIG = new InjectionToken<HttpCacheConfig>('HTTP_CACHE_CONFIG');

export type CacheStorageStrategy = 'memory' | 'localStorage' | 'sessionStorage';
export type CacheContextKey = string | number;

export interface ContextOptions {
  cache?: boolean;
  ttl?: number;
  key?: CacheContextKey | ((request: HttpRequest<any>) => CacheContextKey);
  bucket?: CacheBucket;
  version?: string;
  clearCachePredicate?<T>(
    previousRequest: HttpRequest<T> | undefined,
    currentRequest: HttpRequest<T>,
    key: string,
  ): boolean;
  context?: HttpContext;
  mode?: HttpCacheConfig['mode'];
  returnSource?: Observable<HttpResponse<any>>;
  storage?: CacheStorageStrategy;
}

export class CacheBucket extends Set<string> {}

const CACHE_CONTEXT = new HttpContextToken<ContextOptions>(() => ({}));

export function withCache(options: ContextOptions = {}): HttpContext {
  const { context, ...remainingOptions } = options;
  return (context ?? new HttpContext()).set(CACHE_CONTEXT, {
    cache: true,
    returnSource: EMPTY,
    ...remainingOptions,
  });
}

export abstract class KeySerializer {
  abstract serialize(request: HttpRequest<any>, context: ContextOptions): string;
}

export class DefaultKeySerializer extends KeySerializer {
  serialize(request: HttpRequest<any>, context: ContextOptions): string {
    const { key } = context;
    if (key) {
      return (typeof key === 'function' ? key(request) : key).toString();
    }
    return request.urlWithParams;
  }
}

export abstract class HttpCacheGuard {
  abstract canActivate(request: HttpRequest<any>): boolean;
}

export class DefaultHttpCacheGuard implements HttpCacheGuard {
  canActivate(request: HttpRequest<any>): boolean {
    return request.method === 'GET' && request.responseType === 'json';
  }
}

export function requestDataChanged(
  previousRequest: HttpRequest<any> | undefined,
  currentRequest: HttpRequest<any>,
): boolean {
  return (
    previousRequest?.urlWithParams !== currentRequest.urlWithParams ||
    JSON.stringify(previousRequest?.body) !== JSON.stringify(currentRequest.body)
  );
}

const CACHE_STORAGES = new InjectionToken<CacheStorageStrategy[]>('CACHE_STORAGES');
const CACHE_DEFAULT_STORAGE = new InjectionToken<CacheStorageStrategy>('CACHE_DEFAULT_STORAGE');

const VERSIONS_KEY = 'NgHttpCachingCashew::versions';

/**
 * The cache versions of a browser storage, kept into the same storage as its entries:
 * otherwise after a page reload every version would look changed.
 */
class StorageVersions extends Map<string, string> {
  constructor(private readonly storage: Storage) {
    super();
    try {
      const saved = JSON.parse(storage.getItem(VERSIONS_KEY) ?? '{}') as Record<string, string>;
      Object.entries(saved).forEach(([key, version]) => super.set(key, version));
    } catch {
      // unreadable: start over
    }
  }

  override set(key: string, value: string): this {
    super.set(key, value);
    this.save();
    return this;
  }

  override delete(key: string): boolean {
    const deleted = super.delete(key);
    this.save();
    return deleted;
  }

  override clear(): void {
    super.clear();
    this.save();
  }

  private save(): void {
    try {
      this.storage.setItem(VERSIONS_KEY, JSON.stringify(Object.fromEntries(this)));
    } catch {
      // storage full: the versions stay in memory for this page
    }
  }
}

/**
 * One store per storage strategy, seen by `NgHttpCachingService` as a single store.
 * A new entry goes where its request asks (`withCache({ storage })`), a rewrite of an
 * existing entry stays where the entry is.
 */
class CacheStorages implements NgHttpCachingStorageInterface {
  private readonly stores = new Map<CacheStorageStrategy, NgHttpCachingStorageInterface>();
  private readonly versions = new Map<CacheStorageStrategy, Map<string, string>>();

  constructor(
    strategies: CacheStorageStrategy[],
    private readonly defaultStrategy: CacheStorageStrategy = 'memory',
  ) {
    this.stores.set('memory', new NgHttpCachingMemoryStorage());
    this.versions.set('memory', new Map());
    if (strategies.includes('localStorage')) {
      this.stores.set('localStorage', new NgHttpCachingLocalStorage());
      this.versions.set('localStorage', new StorageVersions(getWebStorage('localStorage')));
    }
    if (strategies.includes('sessionStorage')) {
      this.stores.set('sessionStorage', new NgHttpCachingSessionStorage());
      this.versions.set('sessionStorage', new StorageVersions(getWebStorage('sessionStorage')));
    }
  }

  getVersions(strategy?: CacheStorageStrategy): Map<string, string> {
    this.getStorage(strategy);
    return this.versions.get(strategy ?? this.defaultStrategy) ?? this.versions.get('memory')!;
  }

  clearVersions(): void {
    this.versions.forEach((versions) => versions.clear());
  }

  getStorage(strategy: CacheStorageStrategy = this.defaultStrategy): NgHttpCachingStorageInterface {
    if (strategy !== 'localStorage' && strategy !== 'sessionStorage') {
      return this.stores.get('memory')!;
    }
    const store = this.stores.get(strategy);
    if (!store) {
      const provider = strategy === 'localStorage' ? 'withLocalStorage' : 'withSessionStorage';
      throw new Error(
        `HttpCacheManager: ${strategy} strategy chosen, but not available. Did you forget to configure it via \`${provider}()\`?`,
      );
    }
    return store;
  }

  get size(): number {
    let size = 0;
    this.stores.forEach((store) => (size += store.size));
    return size;
  }

  clear(): void {
    this.stores.forEach((store) => store.clear());
  }

  delete(key: string): boolean {
    let deleted = false;
    this.stores.forEach((store) => (deleted = store.delete(key) || deleted));
    return deleted;
  }

  forEach<K = any, T = any>(
    callbackfn: (value: NgHttpCachingEntry<K, T>, key: string) => void,
  ): void {
    this.stores.forEach((store) => store.forEach(callbackfn));
  }

  get<K = any, T = any>(key: string): Readonly<NgHttpCachingEntry<K, T>> | undefined {
    for (const store of this.stores.values()) {
      const entry = store.get<K, T>(key);
      if (entry) {
        return entry;
      }
    }
    return undefined;
  }

  has(key: string): boolean {
    for (const store of this.stores.values()) {
      if (store.has(key)) {
        return true;
      }
    }
    return false;
  }

  set<K = any, T = any>(key: string, value: NgHttpCachingEntry<K, T>): void {
    // a request restored from a browser storage has lost its context, so it falls back to
    // the store already holding the key
    const strategy = value.request.context.get(CACHE_CONTEXT).storage;
    let target: NgHttpCachingStorageInterface | undefined;
    if (strategy) {
      target = this.getStorage(strategy);
    } else {
      for (const store of this.stores.values()) {
        if (store.has(key)) {
          target = store;
          break;
        }
      }
    }
    target ??= this.getStorage();
    this.stores.forEach((store) => store !== target && store.delete(key));
    target.set(key, value);
  }

  destroy(): void {
    this.stores.forEach((store) => store.destroy?.());
  }
}

@Injectable()
export class HttpCacheManager {
  private readonly config = inject(HTTP_CACHE_CONFIG);
  private readonly service = inject(NgHttpCachingService);
  private readonly guard = inject(HttpCacheGuard);
  private readonly requests = new Map<string, HttpRequest<any>>();

  private get storages(): CacheStorages {
    return this.service.getStore() as CacheStorages;
  }

  validate(key: string, strategy?: CacheStorageStrategy): boolean {
    const store = this.storages.getStorage(strategy);
    const entry = store.get(key);
    if (entry && !this.service.isExpired(entry)) {
      return true;
    }
    store.delete(key);
    return false;
  }

  get<T = any>(key: string, strategy?: CacheStorageStrategy): HttpResponse<T> {
    const entry = this.storages.getStorage(strategy).get<any, T>(key);
    return (entry && this._resolveResponse(entry.response))!;
  }

  has(key: string, strategy?: CacheStorageStrategy): boolean {
    return this.storages.getStorage(strategy).has(key);
  }

  set(
    key: string,
    body: any,
    {
      ttl,
      bucket,
      strategy,
    }: { ttl?: number; bucket?: CacheBucket; strategy?: CacheStorageStrategy } = {},
  ): void {
    this.storages.getStorage(strategy);
    const response =
      body instanceof HttpResponse ? body : new HttpResponse({ body, status: 200, url: key });
    const request = this._toCacheRequest(new HttpRequest('GET', key), key, ttl, strategy);
    this.service.addToCache(request, response);
    bucket?.add(key);
  }

  delete(
    key: string | CacheBucket,
    {
      deleteRequests,
      deleteVersions,
      strategy,
    }: { deleteVersions?: boolean; deleteRequests?: boolean; strategy?: CacheStorageStrategy } = {},
  ): void {
    if (key instanceof CacheBucket) {
      key.forEach((value) => this.delete(value, { deleteRequests, deleteVersions, strategy }));
      key.clear();
      return;
    }
    this.storages.getStorage(strategy);
    this.service.clearCacheByKey(key);
    if (deleteRequests) {
      this.requests.delete(key);
    }
    if (deleteVersions) {
      this.storages.getVersions(strategy).delete(key);
    }
  }

  /**
   * With a strategy, clear only that storage. Without, clear all of them.
   */
  clear(strategy?: CacheStorageStrategy): void {
    if (strategy) {
      const keys: string[] = [];
      this.storages.getStorage(strategy).forEach((_, key) => keys.push(key));
      this.service.clearCacheByKeys(keys);
      this.storages.getVersions(strategy).clear();
    } else {
      this.service.clearCache();
      this.storages.clearVersions();
      this.requests.clear();
    }
  }

  _getRequests(): Map<string, HttpRequest<any>> {
    return this.requests;
  }

  _getVersions(strategy?: CacheStorageStrategy): Map<string, string> {
    return this.storages.getVersions(strategy);
  }

  _isCacheable(canActivate: boolean, cache: boolean): boolean {
    const strategy = this.config.strategy;
    if (strategy === 'explicit') {
      return cache;
    }
    if (canActivate && strategy === 'implicit') {
      return cache;
    }
    return false;
  }

  _canActivate(request: HttpRequest<any>): boolean {
    return this.guard.canActivate(request);
  }

  _resolveResponse<T = any>(event: HttpResponse<T>): HttpResponse<T> {
    return this.config.responseSerializer
      ? event.clone({ body: this.config.responseSerializer(event.body) })
      : event;
  }

  /**
   * The request handed to `NgHttpCachingService`: the cashew key and storage go into a
   * copy of its context, the ttl into the lifetime header so it survives a browser storage.
   */
  _toCacheRequest<T>(
    request: HttpRequest<T>,
    key: string,
    ttl?: number,
    strategy?: CacheStorageStrategy,
  ): HttpRequest<T> {
    // a copy, because the caller may reuse the same context for other requests
    const context = new HttpContext();
    for (const token of request.context.keys()) {
      context.set(token, request.context.get(token));
    }
    // read from the copy: `get` writes the default value into the context it reads
    context.set(NG_HTTP_CACHING_CONTEXT, {
      ...context.get(NG_HTTP_CACHING_CONTEXT),
      getKey: () => key,
    });
    context.set(CACHE_CONTEXT, { ...context.get(CACHE_CONTEXT), storage: strategy });
    return request.clone({
      context,
      // `||` like cashew: a ttl of 0 means the default one
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
      headers: request.headers.set(NgHttpCachingHeaders.LIFETIME, String(ttl || this.config.ttl)),
    });
  }
}

const httpCacheInterceptor: HttpInterceptorFn = (request, next) => {
  if (isPlatformServer(inject(PLATFORM_ID))) {
    return next(request);
  }
  const config = inject(HTTP_CACHE_CONFIG);
  const httpCacheManager = inject(HttpCacheManager);
  const context = request.context.get(CACHE_CONTEXT);
  const key = inject(KeySerializer).serialize(request, context);
  // like cashew, `mode` is read from the request only, the one in the config is ignored
  const {
    cache = config.strategy === 'implicit',
    ttl,
    bucket,
    version,
    mode,
    returnSource = EMPTY,
    storage,
  } = context;

  if (version) {
    const versions = httpCacheManager._getVersions(storage);
    if (versions.get(key) !== version) {
      httpCacheManager.delete(key, { strategy: storage });
    }
    versions.set(key, version);
  }

  if (key && context.clearCachePredicate) {
    const requests = httpCacheManager._getRequests();
    const previous = requests.get(key);
    requests.set(key, request);
    if (context.clearCachePredicate(previous, request, key)) {
      httpCacheManager.delete(key, { strategy: storage });
    }
  }

  if (!httpCacheManager._isCacheable(httpCacheManager._canActivate(request), cache)) {
    return next(request);
  }
  bucket?.add(key);

  const cacheRequest = httpCacheManager._toCacheRequest(request, key, ttl, storage);
  const service = inject(NgHttpCachingService);
  if (mode === 'stateManagement' && service.getFromCache(cacheRequest)) {
    return returnSource;
  }
  // like cashew, a hit is delivered synchronously: the core interceptor does it async
  if (service.isCacheable(cacheRequest)) {
    const hit = service.getFromCacheWithState(cacheRequest);
    // a stale one is left to the core, that also refreshes it
    if (hit && !hit.stale) {
      return of(hit.response.clone());
    }
  }
  return ngHttpCachingInterceptor(cacheRequest, next);
};

export function withHttpCacheInterceptor(): HttpInterceptorFn {
  return httpCacheInterceptor;
}

export function withConfig(config: Partial<HttpCacheConfig>): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: HTTP_CACHE_CONFIG, useValue: { ...defaultConfig, ...config } },
  ]);
}

export function withLocalStorage(): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: CACHE_STORAGES, useValue: 'localStorage', multi: true },
  ]);
}

/**
 * @deprecated use `withLocalStorage()`.
 */
export function provideHttpCacheLocalStorageStrategy(): EnvironmentProviders {
  return withLocalStorage();
}

export function withSessionStorage(): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: CACHE_STORAGES, useValue: 'sessionStorage', multi: true },
  ]);
}

const isHttpCacheConfig = (value: unknown): value is Partial<HttpCacheConfig> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    obj['strategy'] === 'implicit' ||
    obj['strategy'] === 'explicit' ||
    obj['mode'] === 'stateManagement' ||
    obj['mode'] === 'cache' ||
    typeof obj['ttl'] === 'number' ||
    typeof obj['responseSerializer'] === 'function'
  );
};

export function provideHttpCache(...extensions: EnvironmentProviders[]): EnvironmentProviders;
export function provideHttpCache(
  config: Partial<HttpCacheConfig>,
  ...extensions: EnvironmentProviders[]
): EnvironmentProviders;
export function provideHttpCache(
  configOrExtension?: Partial<HttpCacheConfig> | EnvironmentProviders,
  ...extensions: EnvironmentProviders[]
): EnvironmentProviders {
  let config = defaultConfig;
  let extensionProviders: EnvironmentProviders[] = extensions;
  if (isHttpCacheConfig(configOrExtension)) {
    config = { ...config, ...configOrExtension };
  } else if (configOrExtension) {
    extensionProviders = [configOrExtension, ...extensions];
  }
  return makeEnvironmentProviders([...httpCacheProviders(config), extensionProviders]);
}

const httpCacheProviders = (config: HttpCacheConfig): (Provider | EnvironmentProviders)[] => [
  { provide: HTTP_CACHE_CONFIG, useValue: config },
  { provide: KeySerializer, useClass: DefaultKeySerializer },
  { provide: HttpCacheGuard, useClass: DefaultHttpCacheGuard },
  {
    provide: NG_HTTP_CACHING_CONFIG,
    useFactory: (): NgHttpCachingConfig => ({
      store: new CacheStorages(
        inject(CACHE_STORAGES, { optional: true }) ?? [],
        inject(CACHE_DEFAULT_STORAGE, { optional: true }) ?? undefined,
      ),
      // the interceptor above decides what is cacheable, the ttl travels with each request
      allowedMethod: ['ALL'],
      // without a serializer cashew serves the very instance it keeps: no copy, no freeze
      responseSerializer: inject(HTTP_CACHE_CONFIG).responseSerializer ?? ((body) => body),
    }),
  },
  NgHttpCachingService,
  HttpCacheManager,
];

/**
 * The class interceptor of cashew 3, for `HTTP_INTERCEPTORS`.
 */
@Injectable()
export class HttpCacheInterceptor implements HttpInterceptor {
  private readonly injector = inject(EnvironmentInjector);

  intercept(request: HttpRequest<any>, next: HttpHandler): Observable<HttpEvent<any>> {
    return runInInjectionContext(this.injector, () =>
      httpCacheInterceptor(request, (req) => next.handle(req)),
    );
  }
}

/**
 * The NgModule setup of cashew 3.
 */
@NgModule()
export class HttpCacheInterceptorModule {
  static forRoot(
    config: Partial<HttpCacheConfig> & { skipInterceptorDeclaration?: boolean } = {},
  ): ModuleWithProviders<HttpCacheInterceptorModule> {
    const { skipInterceptorDeclaration, ...cacheConfig } = config;
    return {
      ngModule: HttpCacheInterceptorModule,
      providers: [
        ...httpCacheProviders({ ...defaultConfig, ...cacheConfig }),
        HttpCacheInterceptor,
        skipInterceptorDeclaration
          ? []
          : { provide: HTTP_INTERCEPTORS, useExisting: HttpCacheInterceptor, multi: true },
      ],
    };
  }
}

/**
 * The providers of cashew 3 keeping every entry into `localStorage`.
 */
export const useHttpCacheLocalStorage: Provider[] = [
  { provide: CACHE_STORAGES, useValue: 'localStorage', multi: true },
  { provide: CACHE_DEFAULT_STORAGE, useValue: 'localStorage' },
];
