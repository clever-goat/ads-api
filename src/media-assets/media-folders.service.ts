import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Sequelize } from 'sequelize-typescript';
import { MediaFolder } from './media-folder.model';
import { MediaAsset } from './media-asset.model';

export interface FolderWithCount {
  id: string;
  name: string;
  contentPlanId: string | null;
  fileCount: number;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class MediaFoldersService {
  private readonly logger = new Logger(MediaFoldersService.name);

  constructor(
    @InjectModel(MediaFolder) private readonly folderModel: typeof MediaFolder,
    @InjectModel(MediaAsset) private readonly assetModel: typeof MediaAsset,
    private readonly sequelize: Sequelize,
  ) {}

  /**
   * List all folders for a group, with file count per folder.
   * Also returns a virtual "root" count (files with folder_id = NULL).
   */
  async findAll(
    groupId: string,
  ): Promise<{ folders: FolderWithCount[]; rootFileCount: number }> {
    const folders = await this.folderModel.findAll({
      where: { groupId },
      order: [['name', 'ASC']],
    });

    // File counts in a single query

    const counts = (await this.assetModel.findAll({
      where: { groupId },
      attributes: [
        'folderId',
        [this.sequelize.fn('COUNT', this.sequelize.col('id')), 'count'],
      ],
      group: ['folder_id'],
      raw: true,
    })) as unknown as Array<{ folderId: string | null; count: string }>;

    const countMap = new Map<string | null, number>();
    for (const row of counts) {
      countMap.set(row.folderId, Number(row.count));
    }

    const result: FolderWithCount[] = folders.map((f) => ({
      id: f.id,
      name: f.name,
      contentPlanId: f.contentPlanId,
      fileCount: countMap.get(f.id) ?? 0,
      createdAt: f.createdAt,
      updatedAt: f.updatedAt,
    }));

    return {
      folders: result,
      rootFileCount: countMap.get(null) ?? 0,
    };
  }

  async create(groupId: string, name: string): Promise<MediaFolder> {
    try {
      return await this.folderModel.create({ groupId, name });
    } catch (err) {
      if ((err as Error).name === 'SequelizeUniqueConstraintError') {
        throw new BadRequestException(
          `Már létezik "${name}" nevű mappa ebben a projektben.`,
        );
      }
      throw err;
    }
  }

  /**
   * Create a campaign-linked folder (idempotent).
   * If a folder with this contentPlanId already exists, returns it.
   */
  async createForContentPlan(
    groupId: string,
    contentPlanId: string,
    planName: string,
  ): Promise<MediaFolder> {
    const existing = await this.folderModel.findOne({
      where: { groupId, contentPlanId },
    });
    if (existing) return existing;

    // Generate a unique name (append suffix if name collision)
    let name = planName;
    let attempt = 0;
    while (attempt < 5) {
      try {
        return await this.folderModel.create({
          groupId,
          name,
          contentPlanId,
        });
      } catch (err) {
        if ((err as Error).name === 'SequelizeUniqueConstraintError') {
          attempt++;
          name = `${planName} (${attempt})`;
        } else {
          throw err;
        }
      }
    }
    throw new BadRequestException(
      `Nem sikerült mappát létrehozni "${planName}" néven.`,
    );
  }

  async rename(
    id: string,
    groupId: string,
    name: string,
  ): Promise<MediaFolder> {
    const folder = await this.findOrFail(id, groupId);
    try {
      await folder.update({ name });
    } catch (err) {
      if ((err as Error).name === 'SequelizeUniqueConstraintError') {
        throw new BadRequestException(
          `Már létezik "${name}" nevű mappa ebben a projektben.`,
        );
      }
      throw err;
    }
    return folder;
  }

  /**
   * Delete a folder. Files inside move to root (folder_id = NULL).
   * The files themselves are NOT deleted.
   */
  async delete(id: string, groupId: string): Promise<void> {
    const folder = await this.findOrFail(id, groupId);

    // Move files to root before deleting the folder
    await this.assetModel.update(
      { folderId: null },
      { where: { folderId: id } },
    );

    await folder.destroy();
    this.logger.log(
      `Deleted folder ${id} ("${folder.name}"), files moved to root`,
    );
  }

  /**
   * Called during campaign hard-delete. Finds the auto-created folder for
   * the content plan (if any) and either:
   *   - moves its assets to root (default) then removes the folder row
   *   - deletes the assets outright (user explicitly chose this)
   *
   * No-op if the campaign never had a folder.
   */
  async deleteForContentPlan(
    groupId: string,
    contentPlanId: string,
    deleteAssets: boolean,
  ): Promise<void> {
    const folder = await this.folderModel.findOne({
      where: { groupId, contentPlanId },
    });
    if (!folder) return;

    if (deleteAssets) {
      // Storage blobs may remain — separate cleanup job handles orphans.
      await this.assetModel.destroy({ where: { folderId: folder.id } });
    } else {
      await this.assetModel.update(
        { folderId: null },
        { where: { folderId: folder.id } },
      );
    }

    await folder.destroy();
    this.logger.log(
      `Campaign folder ${folder.id} removed (${
        deleteAssets ? 'assets deleted' : 'assets moved to root'
      })`,
    );
  }

  private async findOrFail(id: string, groupId: string): Promise<MediaFolder> {
    const folder = await this.folderModel.findOne({
      where: { id, groupId },
    });
    if (!folder) throw new NotFoundException('Mappa nem található');
    return folder;
  }
}
