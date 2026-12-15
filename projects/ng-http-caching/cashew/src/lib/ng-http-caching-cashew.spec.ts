import { TestBed } from '@angular/core/testing';
import { EnvironmentProviders, PLATFORM_ID, makeEnvironmentProviders } from '@angular/core';
import {
  HTTP_INTERCEPTORS,
  HttpClient,
  HttpContext,
  HttpContextToken,
  HttpRequest,
  HttpResponse,
  provideHttpClient,
  withInterceptors,
  withInterceptorsFromDi,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom, of, toArray } from 'rxjs';
import { NgHttpCachingService } from 'ng-http-caching';
import {
  CacheBucket,
  HttpCacheInterceptorModule,
  HttpCacheManager,
  KeySerializer,
  useHttpCacheLocalStorage,
  provideHttpCache,
  requestDataChanged,
  withCache,
  withHttpCacheInterceptor,
  withLocalStorage,
  withSessionStorage,
} from './ng-http-caching-cashew';

const setup = (cache: EnvironmentProviders = provideHttpCache(), platform = 'browser') => {
  TestBed.configureTestingModule({
    providers: [
      { provide: PLATFORM_ID, useValue: platform },
      provideHttpClient(withInterceptors([withHttpCacheInterceptor()]), withInterceptorsFromDi()),
      provideHttpClientTesting(),
      cache,
    ],
  });
  return {
    http: TestBed.inject(HttpClient),
    ctrl: TestBed.inject(HttpTestingController),
    manager: TestBed.inject(HttpCacheManager),
  };
};

describe('ng-http-caching/cashew', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useRealTimers();
  });

  it('caches only the requests marked by withCache in the explicit strategy', async () => {
    const { http, ctrl } = setup();

    const first = firstValueFrom(http.get('/a', { context: withCache() }));
    ctrl.expectOne('/a').flush({ a: 1 });
    expect(await first).toEqual({ a: 1 });
    expect(await firstValueFrom(http.get('/a', { context: withCache() }))).toEqual({ a: 1 });
    ctrl.expectNone('/a');

    http.get('/b').subscribe();
    ctrl.expectOne('/b').flush({});
    http.get('/b').subscribe();
    ctrl.expectOne('/b').flush({});
    ctrl.verify();
  });

  it('caches GET json requests in the implicit strategy, unless cache is false', async () => {
    const { http, ctrl } = setup(provideHttpCache({ strategy: 'implicit' }));

    http.get('/a').subscribe();
    ctrl.expectOne('/a').flush({});
    await firstValueFrom(http.get('/a'));
    ctrl.expectNone('/a');

    http.get('/b', { context: withCache({ cache: false }) }).subscribe();
    ctrl.expectOne('/b').flush({});
    http.get('/b', { context: withCache({ cache: false }) }).subscribe();
    ctrl.expectOne('/b').flush({});

    http.get('/c', { responseType: 'text' }).subscribe();
    ctrl.expectOne('/c').flush('');
    http.get('/c', { responseType: 'text' }).subscribe();
    ctrl.expectOne('/c').flush('');
    ctrl.verify();
  });

  it('stores the response under the custom key, readable from the manager', () => {
    const { http, ctrl, manager } = setup();

    http.get('/a', { params: { q: '1' }, context: withCache({ key: 'users' }) }).subscribe();
    ctrl.expectOne('/a?q=1').flush({ a: 1 });

    expect(manager.has('users')).toBe(true);
    expect(manager.validate('users')).toBe(true);
    expect(manager.get('users').body).toEqual({ a: 1 });
    expect(manager.has('/a?q=1')).toBe(false);
  });

  it('defaults the key to the url with parameters, and accepts a key function', () => {
    const { http, ctrl, manager } = setup();

    http.get('/a', { params: { q: '1' }, context: withCache() }).subscribe();
    ctrl.expectOne('/a?q=1').flush({});
    http.get('/b', { context: withCache({ key: (req) => req.url + '-fn' }) }).subscribe();
    ctrl.expectOne('/b').flush({});

    expect(manager.has('/a?q=1')).toBe(true);
    expect(manager.has('/b-fn')).toBe(true);
  });

  it('expires an entry after its ttl', () => {
    vi.useFakeTimers();
    const { http, ctrl, manager } = setup(provideHttpCache({ ttl: 10_000 }));

    http.get('/a', { context: withCache() }).subscribe();
    ctrl.expectOne('/a').flush({});
    http.get('/b', { context: withCache({ ttl: 50_000 }) }).subscribe();
    ctrl.expectOne('/b').flush({});

    vi.advanceTimersByTime(20_000);
    expect(manager.validate('/a')).toBe(false);
    expect(manager.has('/a')).toBe(false);
    expect(manager.validate('/b')).toBe(true);
  });

  it('deletes every key of a bucket, and empties it', () => {
    const { http, ctrl, manager } = setup();
    const bucket = new CacheBucket();

    http.get('/a', { context: withCache({ bucket }) }).subscribe();
    ctrl.expectOne('/a').flush({});
    http.get('/b', { context: withCache({ bucket }) }).subscribe();
    ctrl.expectOne('/b').flush({});
    http.get('/c', { context: withCache() }).subscribe();
    ctrl.expectOne('/c').flush({});
    expect([...bucket]).toEqual(['/a', '/b']);

    manager.delete(bucket);

    expect(bucket.size).toBe(0);
    expect(manager.has('/a')).toBe(false);
    expect(manager.has('/b')).toBe(false);
    expect(manager.has('/c')).toBe(true);
    http.get('/a', { context: withCache({ bucket }) }).subscribe();
    ctrl.expectOne('/a').flush({});
  });

  it('serves a value put by set(), and forgets everything on clear()', async () => {
    const { http, ctrl, manager } = setup();
    const bucket = new CacheBucket();

    manager.set('/a', { a: 1 }, { bucket });
    expect(bucket.has('/a')).toBe(true);
    expect(manager.get('/a')).toBeInstanceOf(HttpResponse);
    expect(await firstValueFrom(http.get('/a', { context: withCache() }))).toEqual({ a: 1 });
    ctrl.expectNone('/a');

    manager.set('/b', new HttpResponse({ body: 'b', status: 200 }));
    expect(manager.get('/b').body).toBe('b');

    manager.clear();
    expect(manager.has('/a')).toBe(false);
    expect(manager.has('/b')).toBe(false);
    expect(manager.get('/a')).toBeUndefined();
  });

  it('completes without a value on a hit in stateManagement mode', async () => {
    const { http, ctrl } = setup();
    const context = () => withCache({ mode: 'stateManagement' });

    http.get('/a', { context: context() }).subscribe();
    ctrl.expectOne('/a').flush({});

    expect(await firstValueFrom(http.get('/a', { context: context() }).pipe(toArray()))).toEqual(
      [],
    );
    const returnSource = of(new HttpResponse({ body: 'state' }));
    expect(
      await firstValueFrom(
        http.get('/a', { context: withCache({ mode: 'stateManagement', returnSource }) }),
      ),
    ).toBe('state');
    ctrl.verify();
  });

  it('ignores the mode of the config, like cashew', async () => {
    const { http, ctrl } = setup(provideHttpCache({ mode: 'stateManagement' }));

    http.get('/a', { context: withCache() }).subscribe();
    ctrl.expectOne('/a').flush({ a: 1 });
    expect(await firstValueFrom(http.get('/a', { context: withCache() }))).toEqual({ a: 1 });
  });

  it('refetches when the version changes', () => {
    const { http, ctrl } = setup();

    http.get('/a', { context: withCache({ version: '1' }) }).subscribe();
    ctrl.expectOne('/a').flush({});
    http.get('/a', { context: withCache({ version: '1' }) }).subscribe();
    ctrl.expectNone('/a');
    http.get('/a', { context: withCache({ version: '2' }) }).subscribe();
    ctrl.expectOne('/a').flush({});
  });

  it('keeps a versioned entry of localStorage across a page reload', async () => {
    const context = () => withCache({ storage: 'localStorage', version: '1' });
    const first = setup(provideHttpCache(withLocalStorage()));
    first.http.get('/a', { context: context() }).subscribe();
    first.ctrl.expectOne('/a').flush({ a: 1 });
    TestBed.resetTestingModule();

    const { http, ctrl } = setup(provideHttpCache(withLocalStorage()));
    expect(await firstValueFrom(http.get('/a', { context: context() }))).toEqual({ a: 1 });
    ctrl.verify();
  });

  it('refetches when clearCachePredicate says so', () => {
    const { http, ctrl } = setup();
    const context = () => withCache({ key: 'list', clearCachePredicate: requestDataChanged });

    http.get('/a', { params: { q: '1' }, context: context() }).subscribe();
    ctrl.expectOne('/a?q=1').flush({});
    http.get('/a', { params: { q: '1' }, context: context() }).subscribe();
    ctrl.expectNone('/a?q=1');
    http.get('/a', { params: { q: '2' }, context: context() }).subscribe();
    ctrl.expectOne('/a?q=2').flush({});
  });

  it('keeps an entry in the storage asked by the request', () => {
    const { http, ctrl, manager } = setup(provideHttpCache(withLocalStorage()));

    http.get('/a', { context: withCache({ storage: 'localStorage' }) }).subscribe();
    ctrl.expectOne('/a').flush({ a: 1 });
    http.get('/b', { context: withCache() }).subscribe();
    ctrl.expectOne('/b').flush({});

    expect(manager.has('/a', 'localStorage')).toBe(true);
    expect(manager.has('/a')).toBe(false);
    expect(manager.has('/b')).toBe(true);
    expect(manager.has('/b', 'localStorage')).toBe(false);
    expect(localStorage.length).toBe(1);

    manager.clear('localStorage');
    expect(manager.has('/a', 'localStorage')).toBe(false);
    expect(manager.has('/b')).toBe(true);
  });

  it('throws when the storage asked was not provided', () => {
    const { manager } = setup(provideHttpCache(withSessionStorage()));
    expect(manager.has('/a', 'sessionStorage')).toBe(false);
    expect(() => manager.has('/a', 'localStorage')).toThrow(/withLocalStorage/);
  });

  it('does not cache on the server', () => {
    const { http, ctrl } = setup(provideHttpCache(), 'server');

    http.get('/a', { context: withCache() }).subscribe();
    ctrl.expectOne('/a').flush({});
    http.get('/a', { context: withCache() }).subscribe();
    ctrl.expectOne('/a').flush({});
  });

  it('serves the stored instance without freezing it, unless a serializer is set', async () => {
    const { http, ctrl } = setup();
    http.get<{ a: number }>('/a', { context: withCache() }).subscribe();
    ctrl.expectOne('/a').flush({ a: 1 });
    const body = await firstValueFrom(http.get<{ a: number }>('/a', { context: withCache() }));
    expect(Object.isFrozen(body)).toBe(false);
    TestBed.resetTestingModule();

    const serialized = setup(provideHttpCache({ responseSerializer: (b) => ({ ...b }) }));
    serialized.http.get('/a', { context: withCache() }).subscribe();
    serialized.ctrl.expectOne('/a').flush({ a: 1 });
    const one = await firstValueFrom(serialized.http.get('/a', { context: withCache() }));
    const two = await firstValueFrom(serialized.http.get('/a', { context: withCache() }));
    expect(one).toEqual({ a: 1 });
    expect(one).not.toBe(two);
  });

  it('leaves the context of the caller untouched and keeps its other tokens', () => {
    const TOKEN = new HttpContextToken(() => 'default');
    const seen: string[] = [];
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(
          withInterceptors([
            withHttpCacheInterceptor(),
            (req, next) => {
              seen.push(req.context.get(TOKEN));
              return next(req);
            },
          ]),
        ),
        provideHttpClientTesting(),
        provideHttpCache(),
      ],
    });
    const http = TestBed.inject(HttpClient);
    const ctrl = TestBed.inject(HttpTestingController);
    const context = withCache({ context: new HttpContext().set(TOKEN, 'mine') });

    http.get('/a', { context }).subscribe();
    const req = ctrl.expectOne('/a');
    expect(req.request.headers.keys()).toEqual([]);
    req.flush({});
    expect(seen).toEqual(['mine']);
    expect([...context.keys()].length).toBe(2);
  });

  it('accepts a custom KeySerializer', () => {
    class UpperKeySerializer extends KeySerializer {
      serialize(req: HttpRequest<any>): string {
        return req.url.toUpperCase();
      }
    }
    const { http, ctrl, manager } = setup(
      makeEnvironmentProviders([
        provideHttpCache(),
        { provide: KeySerializer, useClass: UpperKeySerializer },
      ]),
    );

    http.get('/a', { context: withCache() }).subscribe();
    ctrl.expectOne('/a').flush({});
    expect(manager.has('/A')).toBe(true);
  });

  it('delivers a cache hit synchronously', () => {
    const { http, ctrl } = setup();
    http.get('/a', { context: withCache() }).subscribe();
    ctrl.expectOne('/a').flush({ a: 1 });

    let body: unknown;
    http.get('/a', { context: withCache() }).subscribe((res) => (body = res));
    expect(body).toEqual({ a: 1 });
  });

  it('caches parallel requests with a version', () => {
    const { http, ctrl, manager } = setup();
    const urls = ['/a', '/b', '/c'];
    urls.forEach((url) => http.get(url, { context: withCache({ version: 'v1' }) }).subscribe());
    urls.forEach((url) => ctrl.expectOne(url).flush({}));
    expect(urls.filter((url) => manager.has(url))).toEqual(urls);
  });

  it('does not register the class interceptor of ng-http-caching', () => {
    setup();
    expect(TestBed.inject(HTTP_INTERCEPTORS, [])).toEqual([]);
    expect(TestBed.inject(NgHttpCachingService)).toBeTruthy();
  });

  describe('cashew 3 module API', () => {
    const setupModule = (...providers: any[]) => {
      TestBed.configureTestingModule({
        imports: [HttpCacheInterceptorModule.forRoot({ ttl: 5000 })],
        providers: [
          provideHttpClient(withInterceptorsFromDi()),
          provideHttpClientTesting(),
          ...providers,
        ],
      });
      return {
        http: TestBed.inject(HttpClient),
        ctrl: TestBed.inject(HttpTestingController),
        manager: TestBed.inject(HttpCacheManager),
      };
    };

    it('caches through the class interceptor registered by forRoot', async () => {
      const { http, ctrl, manager } = setupModule();

      http.get('/a', { context: withCache({ key: 'a' }) }).subscribe();
      ctrl.expectOne('/a').flush({ a: 1 });
      expect(await firstValueFrom(http.get('/a', { context: withCache({ key: 'a' }) }))).toEqual({
        a: 1,
      });
      ctrl.verify();
      expect(manager.has('a')).toBe(true);
    });

    it('keeps every entry into localStorage with useHttpCacheLocalStorage', () => {
      const { http, ctrl, manager } = setupModule(useHttpCacheLocalStorage);

      http.get('/a', { context: withCache() }).subscribe();
      ctrl.expectOne('/a').flush({ a: 1 });

      expect(manager.has('/a')).toBe(true);
      expect(manager.has('/a', 'memory')).toBe(false);
      expect(localStorage.length).toBe(1);
    });

    it('registers no interceptor with skipInterceptorDeclaration', () => {
      TestBed.configureTestingModule({
        imports: [HttpCacheInterceptorModule.forRoot({ skipInterceptorDeclaration: true })],
      });
      expect(TestBed.inject(HTTP_INTERCEPTORS, [])).toEqual([]);
      expect(TestBed.inject(HttpCacheManager)).toBeTruthy();
    });
  });
});
