import { Test } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Sequelize } from 'sequelize-typescript';
import { MediaFoldersService } from '../../../src/media-assets/media-folders.service';
import { MediaFolder } from '../../../src/media-assets/media-folder.model';
import { MediaAsset } from '../../../src/media-assets/media-asset.model';

describe('MediaFoldersService', () => {
  let service: MediaFoldersService;

  const mockFolderModel = {
    findAll: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
  };
  const mockAssetModel = {
    findAll: jest.fn(),
    update: jest.fn(),
    destroy: jest.fn(),
  };
  const mockSequelize = {
    fn: jest.fn().mockReturnValue('COUNT'),
    col: jest.fn().mockReturnValue('id'),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module = await Test.createTestingModule({
      providers: [
        MediaFoldersService,
        { provide: getModelToken(MediaFolder), useValue: mockFolderModel },
        { provide: getModelToken(MediaAsset), useValue: mockAssetModel },
        { provide: Sequelize, useValue: mockSequelize },
      ],
    }).compile();

    service = module.get(MediaFoldersService);
  });

  describe('findAll', () => {
    it('returns folders with file counts and root count', async () => {
      mockFolderModel.findAll.mockResolvedValue([
        { id: 'f1', name: 'Brand', contentPlanId: null, createdAt: new Date(), updatedAt: new Date() },
        { id: 'f2', name: 'Campaign', contentPlanId: 'plan-1', createdAt: new Date(), updatedAt: new Date() },
      ]);
      mockAssetModel.findAll.mockResolvedValue([
        { folderId: 'f1', count: '5' },
        { folderId: 'f2', count: '3' },
        { folderId: null, count: '2' },
      ]);

      const result = await service.findAll('group-1');

      expect(result.folders).toHaveLength(2);
      expect(result.folders[0].fileCount).toBe(5);
      expect(result.folders[1].fileCount).toBe(3);
      expect(result.rootFileCount).toBe(2);
    });

    it('returns zero counts when no files exist', async () => {
      mockFolderModel.findAll.mockResolvedValue([
        { id: 'f1', name: 'Empty', contentPlanId: null, createdAt: new Date(), updatedAt: new Date() },
      ]);
      mockAssetModel.findAll.mockResolvedValue([]);

      const result = await service.findAll('group-1');

      expect(result.folders[0].fileCount).toBe(0);
      expect(result.rootFileCount).toBe(0);
    });
  });

  describe('create', () => {
    it('creates a folder', async () => {
      const folder = { id: 'f1', name: 'Test', groupId: 'g1' };
      mockFolderModel.create.mockResolvedValue(folder);

      const result = await service.create('g1', 'Test');
      expect(result).toEqual(folder);
      expect(mockFolderModel.create).toHaveBeenCalledWith({
        groupId: 'g1',
        name: 'Test',
      });
    });

    it('throws on duplicate name', async () => {
      mockFolderModel.create.mockRejectedValue(
        Object.assign(new Error('unique'), { name: 'SequelizeUniqueConstraintError' }),
      );

      await expect(service.create('g1', 'Duplicate')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('re-throws a non-unique database error unchanged', async () => {
      const dbError = new Error('connection lost');
      mockFolderModel.create.mockRejectedValue(dbError);
      await expect(service.create('g1', 'X')).rejects.toBe(dbError);
    });
  });

  describe('createForContentPlan', () => {
    it('returns existing folder if already created for this plan', async () => {
      const existing = { id: 'f1', name: 'Campaign', contentPlanId: 'plan-1' };
      mockFolderModel.findOne.mockResolvedValue(existing);

      const result = await service.createForContentPlan('g1', 'plan-1', 'Campaign');
      expect(result).toEqual(existing);
      expect(mockFolderModel.create).not.toHaveBeenCalled();
    });

    it('creates new folder if none exists', async () => {
      mockFolderModel.findOne.mockResolvedValue(null);
      const created = { id: 'f2', name: 'Campaign', contentPlanId: 'plan-1' };
      mockFolderModel.create.mockResolvedValue(created);

      const result = await service.createForContentPlan('g1', 'plan-1', 'Campaign');
      expect(result).toEqual(created);
    });

    it('appends a suffix and retries when the plan name collides with an existing folder', async () => {
      mockFolderModel.findOne.mockResolvedValue(null);
      const uniqueError = Object.assign(new Error('unique'), {
        name: 'SequelizeUniqueConstraintError',
      });
      mockFolderModel.create
        .mockRejectedValueOnce(uniqueError)
        .mockResolvedValueOnce({ id: 'f', name: 'Campaign (1)' });

      const result = await service.createForContentPlan('g1', 'plan-1', 'Campaign');
      expect(result).toEqual({ id: 'f', name: 'Campaign (1)' });
      expect(mockFolderModel.create).toHaveBeenCalledTimes(2);
      expect(mockFolderModel.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ name: 'Campaign (1)' }),
      );
    });

    it('gives up with BadRequest after 5 name-collision retries', async () => {
      mockFolderModel.findOne.mockResolvedValue(null);
      const uniqueError = Object.assign(new Error('unique'), {
        name: 'SequelizeUniqueConstraintError',
      });
      mockFolderModel.create.mockRejectedValue(uniqueError);

      await expect(
        service.createForContentPlan('g1', 'plan-1', 'Campaign'),
      ).rejects.toThrow(BadRequestException);
    });

    it('re-throws non-unique errors during createForContentPlan retry loop', async () => {
      mockFolderModel.findOne.mockResolvedValue(null);
      const dbError = new Error('boom');
      mockFolderModel.create.mockRejectedValue(dbError);
      await expect(
        service.createForContentPlan('g1', 'plan-1', 'Campaign'),
      ).rejects.toBe(dbError);
    });
  });

  describe('rename', () => {
    it('renames a folder', async () => {
      const folder = { id: 'f1', name: 'Old', update: jest.fn() };
      mockFolderModel.findOne.mockResolvedValue(folder);

      await service.rename('f1', 'g1', 'New');
      expect(folder.update).toHaveBeenCalledWith({ name: 'New' });
    });

    it('throws NotFoundException if folder missing', async () => {
      mockFolderModel.findOne.mockResolvedValue(null);

      await expect(service.rename('nope', 'g1', 'New')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws BadRequest when the new name collides with an existing folder', async () => {
      const folder = {
        id: 'f1',
        name: 'Old',
        update: jest.fn().mockRejectedValue(
          Object.assign(new Error('unique'), {
            name: 'SequelizeUniqueConstraintError',
          }),
        ),
      };
      mockFolderModel.findOne.mockResolvedValue(folder);

      await expect(service.rename('f1', 'g1', 'Taken')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('re-throws a non-unique database error during rename', async () => {
      const dbError = new Error('boom');
      const folder = {
        id: 'f1',
        name: 'Old',
        update: jest.fn().mockRejectedValue(dbError),
      };
      mockFolderModel.findOne.mockResolvedValue(folder);
      await expect(service.rename('f1', 'g1', 'X')).rejects.toBe(dbError);
    });
  });

  describe('delete', () => {
    it('moves files to root then deletes folder', async () => {
      const folder = { id: 'f1', name: 'Bye', destroy: jest.fn() };
      mockFolderModel.findOne.mockResolvedValue(folder);

      await service.delete('f1', 'g1');

      expect(mockAssetModel.update).toHaveBeenCalledWith(
        { folderId: null },
        { where: { folderId: 'f1' } },
      );
      expect(folder.destroy).toHaveBeenCalled();
    });

    it('throws NotFoundException when the folder does not belong to the group', async () => {
      mockFolderModel.findOne.mockResolvedValue(null);
      await expect(service.delete('f1', 'other-group')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('deleteForContentPlan', () => {
    it('is a no-op when the campaign never had a folder', async () => {
      mockFolderModel.findOne.mockResolvedValue(null);
      await service.deleteForContentPlan('g1', 'plan-1', false);
      expect(mockAssetModel.update).not.toHaveBeenCalled();
      expect(mockAssetModel.destroy).not.toHaveBeenCalled();
    });

    it('moves assets to root and removes the folder when deleteAssets=false', async () => {
      const folder = { id: 'f1', name: 'Camp', destroy: jest.fn() };
      mockFolderModel.findOne.mockResolvedValue(folder);

      await service.deleteForContentPlan('g1', 'plan-1', false);

      expect(mockAssetModel.update).toHaveBeenCalledWith(
        { folderId: null },
        { where: { folderId: 'f1' } },
      );
      expect(mockAssetModel.destroy).not.toHaveBeenCalled();
      expect(folder.destroy).toHaveBeenCalled();
    });

    it('deletes assets and the folder when deleteAssets=true', async () => {
      const folder = { id: 'f1', name: 'Camp', destroy: jest.fn() };
      mockFolderModel.findOne.mockResolvedValue(folder);

      await service.deleteForContentPlan('g1', 'plan-1', true);

      expect(mockAssetModel.destroy).toHaveBeenCalledWith({
        where: { folderId: 'f1' },
      });
      expect(mockAssetModel.update).not.toHaveBeenCalled();
      expect(folder.destroy).toHaveBeenCalled();
    });
  });
});
