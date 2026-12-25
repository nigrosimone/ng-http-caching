import { NgHttpCachingStorageInterface } from './ng-http-caching-storage.interface';
import { NgHttpCachingEntry } from '../ng-http-caching.service';

/**
 * Store that keeps the cache in memory, the default one: it is empty again after a page reload.
 */
export class NgHttpCachingMemoryStorage
  extends Map<string, NgHttpCachingEntry<any, any>>
  implements NgHttpCachingStorageInterface {}

/**
 * Create a memory store, for the `store` config.
 */
export const withNgHttpCachingMemoryStorage = () => new NgHttpCachingMemoryStorage();
