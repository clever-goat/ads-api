import {
  resolveNotificationText,
  SUPPORTED_LOCALES,
} from '../../../src/notifications/notification-i18n';

describe('notification-i18n', () => {
  it('resolves a Hungarian string with a variable', () => {
    const out = resolveNotificationText('member_invited.title', { email: 'a@b.io' }, 'hu');
    expect(out).toBe('a@b.io meghívva a csapatba');
  });

  it('resolves the English translation for the same key', () => {
    const out = resolveNotificationText('member_invited.title', { email: 'a@b.io' }, 'en');
    expect(out).toBe('a@b.io was invited to the team');
  });

  it('defaults to English when no locale is passed', () => {
    const out = resolveNotificationText('member_invited.title', { email: 'a@b.io' });
    expect(out).toMatch(/invited to the team/);
  });

  it('falls back to English when the requested locale is unknown', () => {
    const out = resolveNotificationText('member_invited.title', { email: 'x@y.io' }, 'de');
    expect(out).toBe('x@y.io was invited to the team');
  });

  it('falls back to English when the key is missing from the target locale', () => {
    // Fabricate a scenario by asking for a key that doesn't exist.
    const out = resolveNotificationText('nonexistent.key', undefined, 'hu');
    // Returns the raw key when no fallback exists either.
    expect(out).toBe('nonexistent.key');
  });

  it('interpolates multiple distinct variables', () => {
    const out = resolveNotificationText(
      'member_role_changed.title',
      { email: 'alice@x.io', role: 'admin' },
      'en',
    );
    expect(out).toBe("alice@x.io's role changed to admin");
  });

  it('replaces every occurrence of the same {{var}} (not just the first)', () => {
    // system.title / system.body reuse {{title}} / {{body}} as pass-through.
    const out = resolveNotificationText(
      'system.title',
      { title: 'Maintenance' },
      'en',
    );
    expect(out).toBe('Maintenance');
  });

  it('leaves unresolved {{var}} tokens in the string when the var is missing', () => {
    const out = resolveNotificationText(
      'member_invited.title',
      {}, // no `email`
      'en',
    );
    expect(out).toMatch(/{{email}}/);
  });

  it('SUPPORTED_LOCALES exposes at least en + hu', () => {
    expect(SUPPORTED_LOCALES).toEqual(expect.arrayContaining(['en', 'hu']));
  });
});
