import { Injectable, BadRequestException, NotFoundException, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import { MediaAsset, MediaSource } from './media-asset.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { AiService } from '../ai/ai.service';
import { BillingService } from '../billing/billing.service';
import { UsageEventType } from '../usage/usage-event.model';
import { GenerateImageDto } from './dto/generate-image.dto';

@Injectable()
export class MediaAssetsService {
  private readonly logger = new Logger(MediaAssetsService.name);
  private supabase;

  constructor(
    @InjectModel(MediaAsset)
    private readonly mediaAssetModel: typeof MediaAsset,
    @InjectModel(BrandIdentity)
    private readonly brandIdentityModel: typeof BrandIdentity,
    private readonly aiService: AiService,
    private readonly billing: BillingService,
    private readonly config: ConfigService,
  ) {
    const url = this.config.get<string>('SUPABASE_URL');
    const key = this.config.get<string>('SUPABASE_SERVICE_KEY');
    if (url && key) {
      this.supabase = createClient(url, key);
    }
  }

  async findAll(groupId: string) {
    return this.mediaAssetModel.findAll({
      where: { groupId },
      order: [['createdAt', 'DESC']],
      limit: 100,
    });
  }

  async generateImage(groupId: string, dto: GenerateImageDto, userId: string) {
    // Check billing limit
    await this.billing.checkCanGenerateImage(groupId);

    // Load brand identity for context
    const brandIdentity = await this.brandIdentityModel.findOne({ where: { groupId } });
    const config = (brandIdentity?.config ?? {}) as Record<string, any>;

    let imagePrompt = dto.customPrompt ?? '';
    if (!imagePrompt) {
      // Use AI to build a smart DALL-E prompt from brand + post context
      imagePrompt = await this.buildImagePrompt(dto.postContent, config, { groupId, userId });
    }

    // Generate with DALL-E
    const result = await this.aiService.generateImage(imagePrompt, { groupId, userId });
    if (!result) {
      throw new BadRequestException('Nem sikerült képet generálni. Próbáld újra.');
    }

    // Download image and upload to Supabase Storage
    const imageUrl = await this.uploadToStorage(groupId, result.url);

    // Create media asset record
    const asset = await this.mediaAssetModel.create({
      groupId,
      url: imageUrl,
      filename: `ai-${Date.now()}.png`,
      mimeType: 'image/png',
      source: MediaSource.AI_GENERATED,
      metadata: { prompt: imagePrompt, model: 'dall-e-3' },
      createdBy: userId,
    });

    // Log usage event
    await this.billing.logEvent(groupId, userId, UsageEventType.IMAGE_GENERATION, null, {
      mediaAssetId: asset.id,
      model: 'dall-e-3',
    });

    return asset;
  }

  async upload(groupId: string, file: Express.Multer.File, userId: string) {
    const imageUrl = await this.uploadBufferToStorage(groupId, file.buffer, file.originalname, file.mimetype);

    return this.mediaAssetModel.create({
      groupId,
      url: imageUrl,
      filename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
      source: MediaSource.UPLOADED,
      createdBy: userId,
    });
  }

  async delete(id: string, groupId: string) {
    const asset = await this.mediaAssetModel.findOne({ where: { id, groupId } });
    if (!asset) throw new NotFoundException('Média nem található.');
    // TODO: delete from Supabase Storage too
    await asset.destroy();
    return { deleted: true };
  }

  private async buildImagePrompt(postContent: string, brandConfig: Record<string, any>, context?: { groupId?: string; userId?: string }): Promise<string> {
    const brand = brandConfig.brandContext ?? {};
    const audience = brandConfig.audience ?? {};
    const tone = brandConfig.toneProfile ?? {};
    const visual = brandConfig.visualIdentity ?? {};
    const contentRules = brandConfig.contentPillars ?? [];

    const brandContext = [
      brand.description && `Cég: ${brand.description}`,
      brand.products?.length && `Termékek/szolgáltatások: ${brand.products.join(', ')}`,
      audience.persona && `Célközönség: ${audience.persona}`,
      audience.ageRange && `Korosztály: ${audience.ageRange}`,
      contentRules.length && `Tartalmi fókusz: ${contentRules.map((p: any) => p.name).join(', ')}`,
      visual.styleNotes && `Vizuális stílus: ${visual.styleNotes}`,
      visual.brandColors && `Márka színek: ${visual.brandColors}`,
      tone.formality !== undefined && `Formalitás: ${tone.formality > 60 ? 'formális' : tone.formality < 40 ? 'laza' : 'semleges'}`,
    ].filter(Boolean).join('. ');

    const systemPrompt = `Te egy képi prompt író AI vagy. A feladatod: a megadott social media poszt szövegéhez és a brand kontextushoz illő DALL-E képgenerálási promptot írni angolul.

Szabályok:
- A prompt legyen konkrét és vizuálisan leíró
- Illeszkedjen a márka stílusához és célközönségéhez
- NE tartalmazzon szöveget/betűket a képen
- Legyen professzionális, social media poszthoz illő
- Max 200 szó
- CSAK a promptot add vissza, semmi mást`;

    const userPrompt = `Brand kontextus: ${brandContext || 'Nincs megadva'}

Poszt szövege: "${postContent.slice(0, 500)}"

Írj egy DALL-E promptot ehhez a poszthoz!`;

    const result = await this.aiService.generateText(systemPrompt, userPrompt, context);

    // Fallback if AI fails
    return result ?? `Professional social media post image. Context: "${postContent.slice(0, 200)}". Style: clean, modern. No text in the image.`;
  }

  private async uploadToStorage(groupId: string, sourceUrl: string): Promise<string> {
    if (!this.supabase) {
      // Fallback: return the original URL (temporary, expires)
      return sourceUrl;
    }

    // Download image from DALL-E temporary URL
    const response = await fetch(sourceUrl);
    const buffer = Buffer.from(await response.arrayBuffer());
    const filename = `${groupId}/${Date.now()}-ai.png`;

    const { data, error } = await this.supabase.storage
      .from('media')
      .upload(filename, buffer, { contentType: 'image/png', upsert: true });

    if (error) {
      this.logger.error('Supabase storage upload failed', error.message);
      return sourceUrl; // Fallback
    }

    const { data: publicData } = this.supabase.storage.from('media').getPublicUrl(filename);
    return publicData.publicUrl;
  }

  private async uploadBufferToStorage(groupId: string, buffer: Buffer, originalName: string, mimeType: string): Promise<string> {
    if (!this.supabase) {
      throw new BadRequestException('Storage nem elérhető.');
    }

    const ext = originalName.split('.').pop() ?? 'png';
    const filename = `${groupId}/${Date.now()}.${ext}`;

    const { error } = await this.supabase.storage
      .from('media')
      .upload(filename, buffer, { contentType: mimeType, upsert: true });

    if (error) {
      throw new BadRequestException('Feltöltés sikertelen: ' + error.message);
    }

    const { data: publicData } = this.supabase.storage.from('media').getPublicUrl(filename);
    return publicData.publicUrl;
  }
}
