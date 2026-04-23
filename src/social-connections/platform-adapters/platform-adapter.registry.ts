import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  PLATFORM_ADAPTERS,
  type PlatformAdapter,
} from './platform-adapter.interface';

/**
 * Resolves a SocialConnection.platform string to the matching adapter.
 * Keeps base publisher + token refresh cron platform-agnostic.
 */
@Injectable()
export class PlatformAdapterRegistry {
  private readonly logger = new Logger(PlatformAdapterRegistry.name);
  private readonly map: Map<string, PlatformAdapter>;

  constructor(@Inject(PLATFORM_ADAPTERS) adapters: PlatformAdapter[]) {
    this.map = new Map(adapters.map((a) => [a.platform, a]));
    this.logger.log(
      `Registered platform adapters: ${[...this.map.keys()].join(', ')}`,
    );
  }

  get(platform: string): PlatformAdapter | null {
    return this.map.get(platform) ?? null;
  }

  getOrThrow(platform: string): PlatformAdapter {
    const adapter = this.map.get(platform);
    if (!adapter) {
      throw new Error(`No platform adapter registered for "${platform}"`);
    }
    return adapter;
  }

  /** Platforms that have an adapter — used by token refresh cron to scope its query. */
  platforms(): string[] {
    return [...this.map.keys()];
  }
}
