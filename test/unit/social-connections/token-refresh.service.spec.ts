import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { TokenRefreshService } from '../../../src/social-connections/token-refresh.service';
import { SocialConnectionsService } from '../../../src/social-connections/social-connections.service';
import { EncryptionService } from '../../../src/social-connections/encryption.service';
import { PlatformAdapterRegistry } from '../../../src/social-connections/platform-adapters/platform-adapter.registry';
import { NotificationsService } from '../../../src/notifications/notifications.service';
import { Group } from '../../../src/groups/group.model';
import {
  SocialConnection,
  SocialConnectionStatus,
} from '../../../src/social-connections/social-connection.model';
import { NotificationCategory } from '../../../src/notifications/notification.model';

describe('TokenRefreshService', () => {
  let service: TokenRefreshService;

  const mockConnections = {
    findDueForRefresh: jest.fn(),
    updateTokens: jest.fn(),
    markExpired: jest.fn(),
  };
  const mockEncryption = { decrypt: jest.fn() };
  const mockRegistry = { get: jest.fn(), platforms: jest.fn() };
  const mockNotifications = { send: jest.fn() };
  const mockGroupModel = { findByPk: jest.fn() };

  const origAppRole = process.env.APP_ROLE;

  function fakeConnection(
    overrides: Partial<SocialConnection> = {},
  ): SocialConnection {
    return {
      id: 'conn-1',
      groupId: 'group-1',
      platform: 'facebook',
      status: SocialConnectionStatus.CONNECTED,
      accessToken: 'enc:access',
      refreshToken: null,
      externalAccountName: 'Page',
      ...overrides,
    } as unknown as SocialConnection;
  }

  beforeEach(async () => {
    jest.clearAllMocks();
    process.env.APP_ROLE = 'worker';

    // Sensible defaults
    mockRegistry.platforms.mockReturnValue(['facebook', 'linkedin']);
    mockRegistry.get.mockReturnValue({ refreshToken: jest.fn() });
    mockEncryption.decrypt.mockImplementation((s: string) => `dec(${s})`);
    mockConnections.findDueForRefresh.mockResolvedValue([]);
    mockConnections.updateTokens.mockResolvedValue(undefined);
    mockConnections.markExpired.mockResolvedValue(undefined);
    mockGroupModel.findByPk.mockResolvedValue({ id: 'group-1', organizationId: 'org-1' });
    mockNotifications.send.mockResolvedValue(undefined);

    const module = await Test.createTestingModule({
      providers: [
        TokenRefreshService,
        { provide: getModelToken(Group), useValue: mockGroupModel },
        { provide: SocialConnectionsService, useValue: mockConnections },
        { provide: EncryptionService, useValue: mockEncryption },
        { provide: PlatformAdapterRegistry, useValue: mockRegistry },
        { provide: NotificationsService, useValue: mockNotifications },
      ],
    }).compile();

    service = module.get(TokenRefreshService);
  });

  afterEach(() => {
    if (origAppRole === undefined) delete process.env.APP_ROLE;
    else process.env.APP_ROLE = origAppRole;
  });

  it('no-ops when not running in the worker process', async () => {
    process.env.APP_ROLE = 'api';
    await service.handleRefresh();
    expect(mockConnections.findDueForRefresh).not.toHaveBeenCalled();
  });

  it('does nothing when no connections are due', async () => {
    mockConnections.findDueForRefresh.mockResolvedValue([]);
    await service.handleRefresh();
    expect(mockConnections.updateTokens).not.toHaveBeenCalled();
    expect(mockConnections.markExpired).not.toHaveBeenCalled();
  });

  it('passes the 7-day safety window and registered platforms to findDueForRefresh', async () => {
    await service.handleRefresh();
    const [windowMs, platforms] = mockConnections.findDueForRefresh.mock.calls[0];
    expect(windowMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(platforms).toEqual(['facebook', 'linkedin']);
  });

  it('refreshes a connection when the adapter returns a new token', async () => {
    const conn = fakeConnection();
    const newToken = {
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: new Date('2026-05-01'),
    };
    const adapter = { refreshToken: jest.fn().mockResolvedValue(newToken) };
    mockRegistry.get.mockReturnValue(adapter);
    mockConnections.findDueForRefresh.mockResolvedValue([conn]);

    await service.handleRefresh();

    expect(adapter.refreshToken).toHaveBeenCalledWith(
      conn,
      expect.objectContaining({ accessToken: 'dec(enc:access)' }),
    );
    expect(mockConnections.updateTokens).toHaveBeenCalledWith('conn-1', {
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: newToken.expiresAt,
    });
    expect(mockConnections.markExpired).not.toHaveBeenCalled();
  });

  it('expires the connection when the adapter returns null (user-must-reconnect)', async () => {
    const conn = fakeConnection();
    mockRegistry.get.mockReturnValue({ refreshToken: jest.fn().mockResolvedValue(null) });
    mockConnections.findDueForRefresh.mockResolvedValue([conn]);

    await service.handleRefresh();

    expect(mockConnections.markExpired).toHaveBeenCalledWith('conn-1');
    expect(mockNotifications.send).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: 'org-1',
        groupId: 'group-1',
        category: NotificationCategory.CONNECTION_EXPIRED,
        metadata: expect.objectContaining({ reason: 'adapter_returned_null' }),
      }),
    );
  });

  it('expires the connection when the adapter throws', async () => {
    const conn = fakeConnection();
    mockRegistry.get.mockReturnValue({
      refreshToken: jest.fn().mockRejectedValue(new Error('upstream down')),
    });
    mockConnections.findDueForRefresh.mockResolvedValue([conn]);

    await service.handleRefresh();

    expect(mockConnections.markExpired).toHaveBeenCalledWith('conn-1');
    expect(mockNotifications.send).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ reason: 'adapter_threw' }),
      }),
    );
  });

  it('expires when the stored access token is missing (corrupted row)', async () => {
    const conn = fakeConnection({ accessToken: null as any });
    mockConnections.findDueForRefresh.mockResolvedValue([conn]);

    await service.handleRefresh();

    expect(mockConnections.markExpired).toHaveBeenCalledWith('conn-1');
    expect(mockNotifications.send).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ reason: 'no_stored_access_token' }),
      }),
    );
  });

  it('skips connections whose platform has no registered adapter', async () => {
    const conn = fakeConnection({ platform: 'tiktok' });
    mockRegistry.get.mockReturnValue(undefined);
    mockConnections.findDueForRefresh.mockResolvedValue([conn]);

    await service.handleRefresh();

    expect(mockConnections.updateTokens).not.toHaveBeenCalled();
    expect(mockConnections.markExpired).not.toHaveBeenCalled();
    expect(mockNotifications.send).not.toHaveBeenCalled();
  });

  describe('expire()', () => {
    it('is idempotent — no-op if the connection is already expired', async () => {
      const conn = fakeConnection({ status: SocialConnectionStatus.EXPIRED });
      await service.expire(conn, 'publish_auth_error');
      expect(mockConnections.markExpired).not.toHaveBeenCalled();
      expect(mockNotifications.send).not.toHaveBeenCalled();
    });

    it('marks expired and sends the localized notification', async () => {
      const conn = fakeConnection({ platform: 'linkedin' });
      await service.expire(conn, 'publish_auth_error');

      expect(mockConnections.markExpired).toHaveBeenCalledWith('conn-1');
      expect(mockNotifications.send).toHaveBeenCalledWith(
        expect.objectContaining({
          bodyVars: { platform: 'LinkedIn' },
          metadata: expect.objectContaining({ reason: 'publish_auth_error' }),
        }),
      );
    });

    it('swallows group-lookup failure — mark still happens, notification is skipped', async () => {
      mockGroupModel.findByPk.mockResolvedValue(null);
      const conn = fakeConnection();
      await expect(service.expire(conn, 'reason')).resolves.toBeUndefined();

      expect(mockConnections.markExpired).toHaveBeenCalledWith('conn-1');
      expect(mockNotifications.send).not.toHaveBeenCalled();
    });

    it('swallows notification failure — does not bubble up to the caller', async () => {
      mockNotifications.send.mockRejectedValue(new Error('notif down'));
      const conn = fakeConnection();
      await expect(service.expire(conn, 'reason')).resolves.toBeUndefined();
      expect(mockConnections.markExpired).toHaveBeenCalled();
    });
  });
});
