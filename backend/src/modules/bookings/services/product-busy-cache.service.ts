import { Injectable } from '@nestjs/common';
import { getProviderAvailabilityVersion } from './provider-availability-version';

export interface CacheEntry<T> {
  value: T;
  expiresAt: number;
  providerId?: string;
  providerVersion?: number;
}

@Injectable()
export class ProductBusyCacheService {
  private cache = new Map<string, CacheEntry<any>>();

  get<T = any>(productId: string): T | undefined {
    const key = productId.toString();
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return undefined;
    }
    if (
      entry.providerId &&
      entry.providerVersion !== getProviderAvailabilityVersion(entry.providerId)
    ) {
      this.cache.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T = any>(
    productId: string,
    value: T,
    ttlMs: number = 10_000,
    providerId?: string,
  ): void {
    const key = productId.toString();
    const pid = providerId ? providerId.toString() : undefined;
    this.cache.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
      providerId: pid,
      providerVersion: pid ? getProviderAvailabilityVersion(pid) : undefined,
    });
  }

  invalidate(productId?: string): void {
    if (productId) {
      const prefix = `${productId.toString()}:`;
      for (const k of this.cache.keys()) {
        if (k === productId.toString() || k.startsWith(prefix)) {
          this.cache.delete(k);
        }
      }
    } else {
      this.cache.clear();
    }
  }

  clear(): void {
    this.cache.clear();
  }

  has(productId: string): boolean {
    const key = productId.toString();
    const entry = this.cache.get(key);
    if (!entry) return false;
    if (entry.expiresAt <= Date.now()) {
      this.cache.delete(key);
      return false;
    }
    if (
      entry.providerId &&
      entry.providerVersion !== getProviderAvailabilityVersion(entry.providerId)
    ) {
      this.cache.delete(key);
      return false;
    }
    return true;
  }
}
