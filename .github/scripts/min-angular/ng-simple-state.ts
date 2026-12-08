/**
 * Compiled by check-min-angular.mjs with `ngc` of the oldest Angular of
 * `ng-http-caching/ng-simple-state`: it must compile cleanly. Use its whole public API here. The
 * `@ts-expect-error` line proves that the types are really checked: an unused one is an error too.
 */
import { Injectable, inject } from '@angular/core';
import { NgHttpCachingStorageInterface, provideNgHttpCaching } from 'ng-http-caching';
import {
  NgHttpCachingNgSimpleStateAdapter,
  withNgHttpCachingNgSimpleState,
} from 'ng-http-caching/ng-simple-state';

export const providers = [
  provideNgHttpCaching({ store: withNgHttpCachingNgSimpleState({ storeName: 'cache' }) }),
  provideNgHttpCaching({ store: withNgHttpCachingNgSimpleState() }),
];

@Injectable({ providedIn: 'root' })
export class CacheSize {
  private readonly adapter: NgHttpCachingStorageInterface = inject(
    NgHttpCachingNgSimpleStateAdapter,
  );

  get size(): number {
    return this.adapter.size;
  }

  load(): void {
    // @ts-expect-error a store name is a string
    withNgHttpCachingNgSimpleState({ storeName: 42 });
  }
}
