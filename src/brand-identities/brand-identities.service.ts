import { Injectable, NotFoundException, ForbiddenException, BadRequestException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { BrandIdentity } from './brand-identity.model';
import { BrandIdentityScore } from './brand-identity-score.model';
import { BrandIdentityScoreService } from './brand-identity-score.service';
import { AiService } from '../ai/ai.service';
import { UpdateBrandIdentityDto } from './dto/update-brand-identity.dto';

function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  const result = { ...target };
  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === 'object' &&
      !Array.isArray(target[key])
    ) {
      result[key] = deepMerge(target[key] as Record<string, unknown>, source[key] as Record<string, unknown>);
    } else {
      result[key] = source[key];
    }
  }
  return result;
}

@Injectable()
export class BrandIdentitiesService {
  private readonly logger = new Logger(BrandIdentitiesService.name);

  constructor(
    @InjectModel(BrandIdentity)
    private readonly model: typeof BrandIdentity,
    @InjectModel(BrandIdentityScore)
    private readonly scoreModel: typeof BrandIdentityScore,
    private readonly scoreService: BrandIdentityScoreService,
    private readonly aiService: AiService,
  ) {}

  async findAllForGroup(groupId: string): Promise<BrandIdentity[]> {
    return this.model.findAll({
      where: { groupId },
      include: [BrandIdentityScore],
      order: [['isDefault', 'DESC'], ['createdAt', 'ASC']],
    });
  }

  async findOne(id: string, groupId: string): Promise<BrandIdentity> {
    const bi = await this.model.findOne({
      where: { id, groupId },
      include: [BrandIdentityScore],
    });
    if (!bi) throw new NotFoundException('Brand Identity not found');
    return bi;
  }

  async update(id: string, groupId: string, dto: UpdateBrandIdentityDto): Promise<BrandIdentity> {
    const bi = await this.findOne(id, groupId);

    const updates: Partial<BrandIdentity> = {};

    if (dto.name !== undefined) updates.name = dto.name;
    if (dto.oneLiner !== undefined) updates.oneLiner = dto.oneLiner;

    if (dto.config) {
      // Deep merge: existing config + incoming partial config
      const existingConfig = (bi.config ?? {}) as Record<string, unknown>;
      updates.config = deepMerge(existingConfig, dto.config);
    }

    if (dto.isDefault === true) {
      // Unset other defaults in this group
      await this.model.update({ isDefault: false }, { where: { groupId } });
      updates.isDefault = true;
    }

    await bi.update(updates);

    // Recalculate score
    await this.recalculateScore(bi);

    return this.findOne(id, groupId);
  }

  async recalculateScore(bi: BrandIdentity): Promise<BrandIdentityScore> {
    const config = (bi.config ?? {}) as Record<string, unknown>;
    const { overallScore, breakdown, tips } = this.scoreService.calculate(config, bi.oneLiner);

    const [score] = await this.scoreModel.upsert({
      brandIdentityId: bi.id,
      overallScore,
      breakdown,
      tips,
      calculatedAt: new Date(),
    });

    return score;
  }

  async importWebsite(id: string, groupId: string, url: string): Promise<{ success: boolean; extracted: Record<string, unknown> | null }> {
    const bi = await this.findOne(id, groupId);

    // Fetch the website HTML
    let html: string;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000); // 10s timeout
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'GoatPilot-BrandImporter/1.0' },
      });
      clearTimeout(timeout);

      if (!response.ok) {
        throw new BadRequestException(`A weboldal nem elérhető (HTTP ${response.status})`);
      }
      html = await response.text();
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      this.logger.error(`Website fetch failed for ${url}`, (error as Error).message);
      throw new BadRequestException('A weboldal nem elérhető. Ellenőrizd az URL-t és próbáld újra.');
    }

    // AI extraction
    const extracted = await this.aiService.extractBrandFromWebsite(html, url, { groupId });
    if (!extracted) {
      throw new BadRequestException('Az AI nem tudta elemezni a weboldalt. Próbáld meg egy másik URL-lel.');
    }

    // Deep merge extracted data into config
    const existingConfig = (bi.config ?? {}) as Record<string, unknown>;
    const mergedConfig = deepMerge(existingConfig, {
      ...(extracted.brandContext ? { brandContext: extracted.brandContext } : {}),
      ...(extracted.audience ? { audience: extracted.audience } : {}),
      ...(extracted.detectedTone ? { toneProfile: extracted.detectedTone } : {}),
      importedContent: {
        websiteUrl: url,
        scrapedAt: new Date().toISOString(),
        extractedData: extracted,
      },
    });

    await bi.update({ config: mergedConfig });
    await this.recalculateScore(bi);

    return { success: true, extracted };
  }

  async delete(id: string, groupId: string): Promise<void> {
    const bi = await this.findOne(id, groupId);
    if (bi.isDefault) {
      throw new ForbiddenException('Cannot delete the default Brand Identity');
    }
    await bi.destroy();
  }
}
