import { PlatformAdapterRegistry } from '../../../src/social-connections/platform-adapters/platform-adapter.registry';
import type { PlatformAdapter } from '../../../src/social-connections/platform-adapters/platform-adapter.interface';

function fakeAdapter(platform: string): PlatformAdapter {
  return {
    platform,
    refreshToken: jest.fn(),
    classifyError: jest.fn(),
  } as unknown as PlatformAdapter;
}

describe('PlatformAdapterRegistry', () => {
  it('indexes adapters by their `platform` key', () => {
    const fb = fakeAdapter('facebook');
    const li = fakeAdapter('linkedin');
    const registry = new PlatformAdapterRegistry([fb, li]);

    expect(registry.get('facebook')).toBe(fb);
    expect(registry.get('linkedin')).toBe(li);
  });

  it('returns null for an unknown platform in get()', () => {
    const registry = new PlatformAdapterRegistry([fakeAdapter('facebook')]);
    expect(registry.get('instagram')).toBeNull();
  });

  it('getOrThrow returns the adapter for a registered platform', () => {
    const fb = fakeAdapter('facebook');
    const registry = new PlatformAdapterRegistry([fb]);
    expect(registry.getOrThrow('facebook')).toBe(fb);
  });

  it('getOrThrow raises for an unknown platform', () => {
    const registry = new PlatformAdapterRegistry([fakeAdapter('facebook')]);
    expect(() => registry.getOrThrow('tiktok')).toThrow(
      /No platform adapter registered for "tiktok"/,
    );
  });

  it('platforms() lists every registered platform string', () => {
    const registry = new PlatformAdapterRegistry([
      fakeAdapter('facebook'),
      fakeAdapter('linkedin'),
      fakeAdapter('x'),
    ]);
    expect(registry.platforms().sort()).toEqual(['facebook', 'linkedin', 'x']);
  });

  it('handles an empty adapter list (defensive — not used in prod)', () => {
    const registry = new PlatformAdapterRegistry([]);
    expect(registry.platforms()).toEqual([]);
    expect(registry.get('facebook')).toBeNull();
  });

  it('later entries win when two adapters share a platform key', () => {
    // The DI providers list is authoritative — if someone accidentally
    // registers two FB adapters, the second one wins (Map behavior).
    const first = fakeAdapter('facebook');
    const second = fakeAdapter('facebook');
    const registry = new PlatformAdapterRegistry([first, second]);
    expect(registry.get('facebook')).toBe(second);
    expect(registry.platforms()).toEqual(['facebook']);
  });
});
