import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MediaAssetsService } from '../../../src/media-assets/media-assets.service';
import { MediaAsset } from '../../../src/media-assets/media-asset.model';
import { BrandIdentity } from '../../../src/brand-identities/brand-identity.model';
import { AiService } from '../../../src/ai/ai.service';
import { ContentModerationService } from '../../../src/ai/content-moderation.service';
import { BillingService } from '../../../src/billing/billing.service';

describe('MediaAssetsService', () => {
  let service: MediaAssetsService;

  const mockAssetModel = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
  };
  const mockBiModel = { findOne: jest.fn() };
  const mockAiService = {
    generateImage: jest.fn(),
    generateText: jest.fn().mockResolvedValue('generated dall-e prompt'),
  };
  const mockBilling = {
    checkCanGenerateImage: jest.fn(),
    logEvent: jest.fn(),
  };
  const mockConfig = { get: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockBilling.checkCanGenerateImage.mockResolvedValue(undefined);

    const module = await Test.createTestingModule({
      providers: [
        MediaAssetsService,
        { provide: getModelToken(MediaAsset), useValue: mockAssetModel },
        { provide: getModelToken(BrandIdentity), useValue: mockBiModel },
        { provide: AiService, useValue: mockAiService },
        {
          provide: ContentModerationService,
          useValue: {
            assertInputSafe: jest.fn().mockResolvedValue({ flagged: false, blocked: false }),
            check: jest.fn().mockResolvedValue({ flagged: false, blocked: false }),
          },
        },
        { provide: BillingService, useValue: mockBilling },
        { provide: ConfigService, useValue: mockConfig },
      ],
    }).compile();

    service = module.get(MediaAssetsService);
  });

  describe('findAll', () => {
    it('returns all assets for a group', async () => {
      mockAssetModel.findAll.mockResolvedValue([{ id: 'a1' }]);

      const result = await service.findAll('group-1');

      expect(result).toHaveLength(1);
      expect(mockAssetModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { groupId: 'group-1' },
        }),
      );
    });

    it('filters by folderId when provided', async () => {
      mockAssetModel.findAll.mockResolvedValue([]);

      await service.findAll('group-1', 'folder-1');

      expect(mockAssetModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { groupId: 'group-1', folderId: 'folder-1' },
        }),
      );
    });

    it('filters root-level assets when folderId=null', async () => {
      mockAssetModel.findAll.mockResolvedValue([]);

      await service.findAll('group-1', null);

      expect(mockAssetModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { groupId: 'group-1', folderId: null },
        }),
      );
    });
  });

  describe('move', () => {
    it('moves an asset to a folder', async () => {
      const asset = { id: 'a1', update: jest.fn() };
      mockAssetModel.findOne.mockResolvedValue(asset);

      await service.move('a1', 'group-1', 'folder-1');

      expect(asset.update).toHaveBeenCalledWith({ folderId: 'folder-1' });
    });

    it('moves an asset to root (folderId=null)', async () => {
      const asset = { id: 'a1', update: jest.fn() };
      mockAssetModel.findOne.mockResolvedValue(asset);

      await service.move('a1', 'group-1', null);

      expect(asset.update).toHaveBeenCalledWith({ folderId: null });
    });

    it('throws when asset not found', async () => {
      mockAssetModel.findOne.mockResolvedValue(null);

      await expect(service.move('a-nope', 'group-1', null)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('bulkMove', () => {
    it('moves multiple assets at once', async () => {
      mockAssetModel.update.mockResolvedValue([3]);

      const result = await service.bulkMove(
        ['a1', 'a2', 'a3'],
        'group-1',
        'folder-1',
      );

      expect(result).toEqual({ moved: 3 });
      expect(mockAssetModel.update).toHaveBeenCalledWith(
        { folderId: 'folder-1' },
        { where: { id: ['a1', 'a2', 'a3'], groupId: 'group-1' } },
      );
    });
  });

  describe('delete', () => {
    it('deletes an asset', async () => {
      const asset = { id: 'a1', destroy: jest.fn() };
      mockAssetModel.findOne.mockResolvedValue(asset);

      await service.delete('a1', 'group-1');

      expect(asset.destroy).toHaveBeenCalled();
    });

    it('throws when asset not found', async () => {
      mockAssetModel.findOne.mockResolvedValue(null);

      await expect(service.delete('nope', 'group-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('generateImage', () => {
    // When SUPABASE creds are unset the service skips the storage upload and
    // returns the source URL directly — simplest path for unit tests.
    beforeEach(() => {
      mockConfig.get.mockReturnValue(undefined);
      mockBiModel.findOne.mockResolvedValue({
        config: { brandContext: { description: 'Test brand' } },
      });
      mockAiService.generateImage.mockResolvedValue({
        url: 'https://dalle-temp.com/img.png',
      });
      mockAssetModel.create.mockImplementation(async (data) => ({
        id: 'asset-1',
        ...data,
      }));
      mockBilling.logEvent.mockResolvedValue(undefined);
    });

    it('checks the daily/monthly image cap before generating', async () => {
      mockBilling.checkCanGenerateImage.mockRejectedValueOnce(
        new BadRequestException('Limit reached'),
      );

      await expect(
        service.generateImage('grp-1', { postContent: 'x' } as any, 'u-1'),
      ).rejects.toThrow(/Limit reached/);
      expect(mockAiService.generateImage).not.toHaveBeenCalled();
    });

    it('uses the custom prompt verbatim when provided (skips prompt builder)', async () => {
      await service.generateImage(
        'grp-1',
        { postContent: 'x', customPrompt: 'exact prompt here' } as any,
        'u-1',
      );
      // generateText is only called by the builder path — custom prompt must skip it.
      expect(mockAiService.generateText).not.toHaveBeenCalled();
      expect(mockAiService.generateImage).toHaveBeenCalledWith(
        'exact prompt here',
        expect.any(Object),
      );
    });

    it('invokes the prompt builder when no custom prompt is set', async () => {
      await service.generateImage(
        'grp-1',
        { postContent: 'Something interesting' } as any,
        'u-1',
      );
      expect(mockAiService.generateText).toHaveBeenCalled();
    });

    it('throws when DALL-E returns nothing', async () => {
      mockAiService.generateImage.mockResolvedValueOnce(null);
      await expect(
        service.generateImage('grp-1', { postContent: 'x' } as any, 'u-1'),
      ).rejects.toThrow(/Nem sikerült képet generálni/);
    });

    it('falls back to the brand-provided prompt when the builder returns null', async () => {
      // When AI returns null, the builder falls back to a hardcoded string.
      mockAiService.generateText.mockResolvedValueOnce(null);

      await service.generateImage('grp-1', { postContent: 'product launch' } as any, 'u-1');

      // Builder's fallback: "Professional social media post image. Context: …"
      const promptPassedToDallE = mockAiService.generateImage.mock.calls[0][0];
      expect(promptPassedToDallE).toMatch(/Professional social media/);
    });

    it('logs usage against the IMAGE_GENERATION event type with the new asset id', async () => {
      const result = await service.generateImage(
        'grp-1',
        { postContent: 'x' } as any,
        'u-1',
      );
      expect(mockBilling.logEvent).toHaveBeenCalledWith(
        'grp-1',
        'u-1',
        'image_generation',
        null,
        expect.objectContaining({ mediaAssetId: result.id, model: 'dall-e-3' }),
      );
    });

    it('falls back to empty brand config when no brand identity row exists', async () => {
      mockBiModel.findOne.mockResolvedValueOnce(null);
      await service.generateImage('grp-1', { postContent: 'x' } as any, 'u-1');
      expect(mockAssetModel.create).toHaveBeenCalled(); // still succeeds
    });

    it('merges campaign visualOverrides into the brand config', async () => {
      mockBiModel.findOne.mockResolvedValue({
        config: {
          brandContext: { description: 'Acme' },
          visualReferences: {
            imageStyle: 'photographic',
            moodKeywords: ['calm', 'clean'],
            avoid: ['neon'],
          },
        },
      });

      const result = await service.generateImage(
        'grp-1',
        {
          postContent: 'x',
          visualOverrides: {
            imageStyle: 'illustrated',
            moodKeywords: ['bold', 'playful'],
          },
        } as any,
        'u-1',
      );

      // The metadata stored on the asset reflects the MERGED visual — override
      // wins for imageStyle + moodKeywords, untouched `avoid` falls through.
      const created = mockAssetModel.create.mock.calls[0][0];
      expect(created.metadata.style).toBe('illustrated');
      expect(created.metadata.moodKeywords).toEqual(['bold', 'playful']);
      expect(result.id).toBe('asset-1');
    });

    it('stores the provided folderId on the asset (or null at root)', async () => {
      await service.generateImage(
        'grp-1',
        { postContent: 'x', folderId: 'folder-42' } as any,
        'u-1',
      );
      expect(mockAssetModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ folderId: 'folder-42' }),
      );

      mockAssetModel.create.mockClear();
      await service.generateImage(
        'grp-1',
        { postContent: 'x' } as any,
        'u-1',
      );
      expect(mockAssetModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ folderId: null }),
      );
    });
  });

  describe('upload', () => {
    beforeEach(() => {
      mockConfig.get.mockReturnValue(undefined); // no Supabase → service throws on upload
    });

    it('rejects a file whose bytes don\'t match any allowed format', async () => {
      const file = {
        buffer: Buffer.from('this is plain text, not an image'),
        mimetype: 'image/png',
        originalname: 'fake.png',
        size: 30,
      } as any;
      await expect(service.upload('grp-1', file, 'u-1')).rejects.toThrow(
        /nem érvényes kép/,
      );
    });

    it('rejects when the magic bytes contradict the claimed Content-Type', async () => {
      // Real JPEG bytes but claimed as PNG — the classic forged-header attack.
      const jpegBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
      const file = {
        buffer: jpegBuf,
        mimetype: 'image/png', // lie
        originalname: 'sneaky.png',
        size: jpegBuf.length,
      } as any;
      await expect(service.upload('grp-1', file, 'u-1')).rejects.toThrow(
        /valós típusa.*image\/jpeg/,
      );
    });

    it('throws a clean message when Supabase Storage is not configured', async () => {
      // Without supabase, the upload path has nowhere to send the bytes.
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
      const file = {
        buffer: jpeg,
        mimetype: 'image/jpeg',
        originalname: 'valid.jpg',
        size: jpeg.length,
      } as any;
      await expect(service.upload('grp-1', file, 'u-1')).rejects.toThrow(
        /Storage nem elérhető/,
      );
    });
  });
});
