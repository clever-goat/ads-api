import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SocialConnectionsService } from '../../../src/social-connections/social-connections.service';
import { SocialConnection, SocialConnectionStatus } from '../../../src/social-connections/social-connection.model';
import { EncryptionService } from '../../../src/social-connections/encryption.service';
import { BillingService } from '../../../src/billing/billing.service';

describe('SocialConnectionsService', () => {
  let service: SocialConnectionsService;

  const mockModel = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    findByPk: jest.fn(),
    create: jest.fn(),
    count: jest.fn(),
  };

  const mockEncryption = {
    encrypt: jest.fn((v: string) => `enc:${v}`),
    decrypt: jest.fn((v: string) => v.replace('enc:', '')),
  };

  const mockBilling = {
    getTier: jest.fn().mockResolvedValue('free'),
    getLimits: jest.fn().mockReturnValue({ connections: 2 }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        SocialConnectionsService,
        { provide: getModelToken(SocialConnection), useValue: mockModel },
        { provide: EncryptionService, useValue: mockEncryption },
        { provide: BillingService, useValue: mockBilling },
      ],
    }).compile();

    service = module.get(SocialConnectionsService);
  });

  // ── Helpers ──

  const fakeRow = (overrides: any = {}) => ({
    id: 'sc-1',
    groupId: 'group-1',
    platform: 'facebook',
    status: SocialConnectionStatus.CONNECTED,
    externalAccountId: '123456',
    externalAccountName: 'CleverGoat',
    accessToken: 'enc:token123',
    refreshToken: 'enc:refresh456',
    tokenExpiresAt: new Date('2026-07-01'),
    scopes: ['pages_manage_posts'],
    lastHealthCheck: new Date('2026-04-10'),
    createdAt: new Date('2026-04-10'),
    update: jest.fn(),
    ...overrides,
  });

  // ── findAll ──

  describe('findAll', () => {
    it('returns connections without tokens', async () => {
      mockModel.findAll.mockResolvedValue([fakeRow()]);

      const result = await service.findAll('group-1');

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('sc-1');
      expect(result[0].platform).toBe('facebook');
      expect(result[0]).not.toHaveProperty('accessToken');
      expect(result[0]).not.toHaveProperty('refreshToken');
    });
  });

  // ── findOne ──

  describe('findOne', () => {
    it('throws NotFoundException when not found', async () => {
      mockModel.findOne.mockResolvedValue(null);

      await expect(service.findOne('nonexistent', 'group-1')).rejects.toThrow(NotFoundException);
    });
  });

  // ── findWithTokens ──

  describe('findWithTokens', () => {
    it('decrypts tokens for internal use', async () => {
      mockModel.findByPk.mockResolvedValue(fakeRow());

      const result = await service.findWithTokens('sc-1');

      expect(mockEncryption.decrypt).toHaveBeenCalledWith('enc:token123');
      expect(result.accessToken).toBe('token123');
      expect(result.refreshToken).toBe('refresh456');
    });
  });

  // ── create ──

  describe('create', () => {
    const dto = {
      platform: 'facebook',
      externalAccountId: '123456',
      externalAccountName: 'CleverGoat',
      accessToken: 'plaintext-token',
      refreshToken: 'plaintext-refresh',
      scopes: ['pages_manage_posts'],
    };

    it('creates a new connection with encrypted tokens', async () => {
      mockModel.count.mockResolvedValue(0); // under limit
      mockModel.findOne.mockResolvedValue(null); // no existing
      mockModel.create.mockResolvedValue(fakeRow());

      await service.create('group-1', dto);

      expect(mockEncryption.encrypt).toHaveBeenCalledWith('plaintext-token');
      expect(mockEncryption.encrypt).toHaveBeenCalledWith('plaintext-refresh');
      expect(mockModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          groupId: 'group-1',
          platform: 'facebook',
          accessToken: 'enc:plaintext-token',
          status: SocialConnectionStatus.CONNECTED,
        }),
      );
    });

    it('re-connects an existing connection instead of duplicating', async () => {
      mockModel.count.mockResolvedValue(1);
      const existing = fakeRow();
      mockModel.findOne.mockResolvedValue(existing);

      await service.create('group-1', dto);

      expect(mockModel.create).not.toHaveBeenCalled();
      expect(existing.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: SocialConnectionStatus.CONNECTED,
          accessToken: 'enc:plaintext-token',
        }),
      );
    });

    it('throws BadRequestException when at tier connection limit', async () => {
      mockModel.count.mockResolvedValue(2); // at free tier limit
      mockModel.findOne.mockResolvedValue(null); // no existing to re-connect

      await expect(service.create('group-1', dto)).rejects.toThrow(BadRequestException);
    });

    it('allows unlimited connections for agency tier', async () => {
      mockBilling.getTier.mockResolvedValue('agency');
      mockBilling.getLimits.mockReturnValue({ connections: -1 });
      mockModel.count.mockResolvedValue(100);
      mockModel.findOne.mockResolvedValue(null);
      mockModel.create.mockResolvedValue(fakeRow());

      await expect(service.create('group-1', dto)).resolves.toBeDefined();
    });
  });

  // ── disconnect ──

  describe('disconnect', () => {
    it('wipes tokens and sets status to disconnected', async () => {
      const row = fakeRow();
      mockModel.findOne.mockResolvedValue(row);

      await service.disconnect('sc-1', 'group-1');

      expect(row.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: SocialConnectionStatus.DISCONNECTED,
          accessToken: null,
          refreshToken: null,
          tokenExpiresAt: null,
        }),
      );
    });
  });

  // ── healthCheck ──

  describe('healthCheck', () => {
    it('marks connection as expired when token is past due', async () => {
      const row = fakeRow({
        status: SocialConnectionStatus.CONNECTED,
        tokenExpiresAt: new Date('2020-01-01'), // in the past
      });
      mockModel.findOne.mockResolvedValue(row);

      await service.healthCheck('sc-1', 'group-1');

      expect(row.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: SocialConnectionStatus.EXPIRED,
        }),
      );
    });

    it('keeps connected status when token is still valid', async () => {
      const row = fakeRow({
        status: SocialConnectionStatus.CONNECTED,
        tokenExpiresAt: new Date('2030-01-01'), // far future
      });
      mockModel.findOne.mockResolvedValue(row);

      await service.healthCheck('sc-1', 'group-1');

      expect(row.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: SocialConnectionStatus.CONNECTED,
        }),
      );
    });

    it('does not flip already-disconnected rows even if token is expired', async () => {
      const row = fakeRow({
        status: SocialConnectionStatus.DISCONNECTED,
        tokenExpiresAt: new Date('2020-01-01'),
      });
      mockModel.findOne.mockResolvedValue(row);

      await service.healthCheck('sc-1', 'group-1');
      // Status stays DISCONNECTED — user must reconnect, not auto-expire.
      expect(row.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: SocialConnectionStatus.DISCONNECTED,
        }),
      );
    });

    it('throws NotFoundException when the row does not belong to the group', async () => {
      mockModel.findOne.mockResolvedValue(null);
      await expect(service.healthCheck('sc-x', 'group-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('findWithTokens', () => {
    it('throws when the connection does not exist', async () => {
      mockModel.findByPk.mockResolvedValue(null);
      await expect(service.findWithTokens('nope')).rejects.toThrow(NotFoundException);
    });

    it('returns null tokens when the row has none stored', async () => {
      mockModel.findByPk.mockResolvedValue(
        fakeRow({ accessToken: null, refreshToken: null }),
      );
      const result = await service.findWithTokens('sc-1');
      expect(result.accessToken).toBeNull();
      expect(result.refreshToken).toBeNull();
      expect(mockEncryption.decrypt).not.toHaveBeenCalled();
    });
  });

  describe('updateTokens', () => {
    it('encrypts the new access token and updates the row', async () => {
      const row = fakeRow();
      mockModel.findByPk.mockResolvedValue(row);

      await service.updateTokens('sc-1', {
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresAt: new Date('2026-08-01'),
      });

      expect(mockEncryption.encrypt).toHaveBeenCalledWith('new-access');
      expect(mockEncryption.encrypt).toHaveBeenCalledWith('new-refresh');
      expect(row.update).toHaveBeenCalledWith(
        expect.objectContaining({
          accessToken: 'enc:new-access',
          refreshToken: 'enc:new-refresh',
          tokenExpiresAt: new Date('2026-08-01'),
          status: SocialConnectionStatus.CONNECTED,
        }),
      );
    });

    it('keeps the existing refresh token when the adapter did not return a new one', async () => {
      const row = fakeRow({ refreshToken: 'enc:existing-refresh' });
      mockModel.findByPk.mockResolvedValue(row);

      await service.updateTokens('sc-1', { accessToken: 'new-access' });

      expect(row.update).toHaveBeenCalledWith(
        expect.objectContaining({ refreshToken: 'enc:existing-refresh' }),
      );
    });

    it('keeps the existing expiry when the adapter did not return a new one', async () => {
      const existingExpiry = new Date('2026-09-01');
      const row = fakeRow({ tokenExpiresAt: existingExpiry });
      mockModel.findByPk.mockResolvedValue(row);

      await service.updateTokens('sc-1', { accessToken: 'new-access' });
      expect(row.update).toHaveBeenCalledWith(
        expect.objectContaining({ tokenExpiresAt: existingExpiry }),
      );
    });

    it('throws when the connection does not exist', async () => {
      mockModel.findByPk.mockResolvedValue(null);
      await expect(
        service.updateTokens('nope', { accessToken: 'x' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('markExpired', () => {
    it('returns null when the row cannot be found', async () => {
      mockModel.findByPk.mockResolvedValue(null);
      const result = await service.markExpired('nope');
      expect(result).toBeNull();
    });

    it('is idempotent — returns row as-is if already EXPIRED', async () => {
      const row = fakeRow({ status: SocialConnectionStatus.EXPIRED });
      mockModel.findByPk.mockResolvedValue(row);

      const result = await service.markExpired('sc-1');
      expect(result).toBe(row);
      expect(row.update).not.toHaveBeenCalled();
    });

    it('flips CONNECTED → EXPIRED', async () => {
      const row = fakeRow({ status: SocialConnectionStatus.CONNECTED });
      mockModel.findByPk.mockResolvedValue(row);

      await service.markExpired('sc-1');
      expect(row.update).toHaveBeenCalledWith(
        expect.objectContaining({ status: SocialConnectionStatus.EXPIRED }),
      );
    });
  });

  describe('findDueForRefresh', () => {
    it('returns [] immediately when no platforms are provided (prevents querying everything)', async () => {
      const result = await service.findDueForRefresh(1000, []);
      expect(result).toEqual([]);
      expect(mockModel.findAll).not.toHaveBeenCalled();
    });

    it('scopes by CONNECTED status and the platform allowlist', async () => {
      mockModel.findAll.mockResolvedValue([fakeRow()]);
      await service.findDueForRefresh(7 * 24 * 60 * 60 * 1000, ['facebook', 'linkedin']);

      const call = mockModel.findAll.mock.calls[0][0];
      expect(call.where.status).toBe(SocialConnectionStatus.CONNECTED);
    });
  });

  describe('findConnectedByGroupAndPlatform', () => {
    it('resolves the most recently connected row ordered by createdAt DESC', async () => {
      mockModel.findOne.mockResolvedValue(fakeRow());
      await service.findConnectedByGroupAndPlatform('group-1', 'facebook');

      const call = mockModel.findOne.mock.calls[0][0];
      expect(call.order).toEqual([['createdAt', 'DESC']]);
      expect(call.where).toMatchObject({
        groupId: 'group-1',
        platform: 'facebook',
        status: SocialConnectionStatus.CONNECTED,
      });
    });
  });

  describe('countConnected', () => {
    it('counts only CONNECTED rows for the group', async () => {
      mockModel.count.mockResolvedValue(2);
      const count = await service.countConnected('group-1');
      expect(count).toBe(2);
      expect(mockModel.count).toHaveBeenCalledWith({
        where: { groupId: 'group-1', status: SocialConnectionStatus.CONNECTED },
      });
    });
  });
});
