import {
  Injectable,
  BadRequestException,
  NotFoundException,
  Logger,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { ConfigService } from '@nestjs/config';
import { createClient } from '@supabase/supabase-js';
import { MediaAsset, MediaSource } from './media-asset.model';
import { BrandIdentity } from '../brand-identities/brand-identity.model';
import { AiService } from '../ai/ai.service';
import { ContentModerationService } from '../ai/content-moderation.service';
import { BillingService } from '../billing/billing.service';
import { UsageEventType } from '../usage/usage-event.model';
import { GenerateImageDto } from './dto/generate-image.dto';
import { getPaletteMoodDescription } from './palette-moods';
import { detectImageMime } from './media-upload.constants';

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
    private readonly moderation: ContentModerationService,
    private readonly billing: BillingService,
    private readonly config: ConfigService,
  ) {
    const url = this.config.get<string>('SUPABASE_URL');
    const key = this.config.get<string>('SUPABASE_SERVICE_ROLE_KEY');
    if (url && key) {
      this.supabase = createClient(url, key);
    }
  }

  /**
   * List media assets, optionally filtered by folder.
   * - folderId=undefined → all assets (no filter)
   * - folderId=null → root-level assets only (no folder)
   * - folderId=<uuid> → assets in that specific folder
   */
  async findAll(groupId: string, folderId?: string | null) {
    const where: Record<string, unknown> = { groupId };
    if (folderId !== undefined) {
      where.folderId = folderId;
    }
    return this.mediaAssetModel.findAll({
      where,
      order: [['createdAt', 'DESC']],
      limit: 100,
    });
  }

  async generateImage(groupId: string, dto: GenerateImageDto, userId: string) {
    // Check billing limit
    await this.billing.checkCanGenerateImage(groupId);

    // Moderate either the user's custom prompt or the post content that will
    // seed the image prompt. Before we spend DALL-E budget we want to know
    // the source text isn't asking for hard-blocked categories.
    const moderationInput = dto.customPrompt ?? dto.postContent ?? '';
    if (moderationInput) {
      await this.moderation.assertInputSafe(moderationInput, {
        groupId,
        userId,
        source: 'image_generate',
      });
    }

    // Load brand identity for context
    const brandIdentity = await this.brandIdentityModel.findOne({
      where: { groupId },
    });
    const config = (brandIdentity?.config ?? {}) as Record<string, any>;

    // Campaign-level visual overrides (passed from generate-post-worker per
    // content plan) win field-by-field over brand-level visualReferences.
    const mergedConfig = dto.visualOverrides
      ? this.mergeVisualOverrides(config, dto.visualOverrides)
      : config;

    let imagePrompt = dto.customPrompt ?? '';
    if (!imagePrompt) {
      imagePrompt = await this.buildImagePrompt(dto.postContent, mergedConfig, {
        groupId,
        userId,
      });
    }

    // Generate with DALL-E
    const result = await this.aiService.generateImage(imagePrompt, {
      groupId,
      userId,
    });
    if (!result) {
      throw new BadRequestException(
        'Nem sikerült képet generálni. Próbáld újra.',
      );
    }

    // Download image and upload to Supabase Storage
    const imageUrl = await this.uploadToStorage(groupId, result.url);

    // Pull the effective visual config (brand merged with overrides) so we
    // can surface the style/mood/notes in the media library detail panel.
    const effectiveVisual =
      (mergedConfig.visualReferences as Record<string, unknown> | undefined) ??
      {};

    // Create media asset record. `prompt` stays for debugging but is intentionally
    // NOT shown in the UI — the detail panel displays style/notes instead.
    const asset = await this.mediaAssetModel.create({
      groupId,
      url: imageUrl,
      filename: `ai-${Date.now()}.png`,
      mimeType: 'image/png',
      source: MediaSource.AI_GENERATED,
      metadata: {
        prompt: imagePrompt,
        model: 'dall-e-3',
        userRequest: dto.postContent,
        style: (effectiveVisual.imageStyle as string) ?? null,
        styleNotes: (effectiveVisual.styleNotes as string) ?? null,
        moodKeywords: (effectiveVisual.moodKeywords as string[]) ?? [],
      },
      createdBy: userId,
      folderId: dto.folderId ?? null,
    });

    // Log usage event
    await this.billing.logEvent(
      groupId,
      userId,
      UsageEventType.IMAGE_GENERATION,
      null,
      {
        mediaAssetId: asset.id,
        model: 'dall-e-3',
      },
    );

    return asset;
  }

  async upload(
    groupId: string,
    file: Express.Multer.File,
    userId: string,
    folderId?: string | null,
  ) {
    // Magic-byte verification: the multer layer already enforces the claimed
    // Content-Type against an allowlist, but a client can lie about the
    // header. Re-check the actual first bytes — if the content doesn't match
    // the claimed type (or is not an allowed image at all), refuse.
    const detectedMime = detectImageMime(file.buffer);
    if (!detectedMime) {
      throw new BadRequestException(
        'A feltöltött fájl nem érvényes kép (JPEG, PNG, WebP, GIF).',
      );
    }
    if (detectedMime !== file.mimetype) {
      throw new BadRequestException(
        `A fájl valós típusa (${detectedMime}) nem egyezik a megadott típussal (${file.mimetype}).`,
      );
    }

    const imageUrl = await this.uploadBufferToStorage(
      groupId,
      file.buffer,
      file.originalname,
      detectedMime,
    );

    return this.mediaAssetModel.create({
      groupId,
      url: imageUrl,
      filename: file.originalname,
      mimeType: detectedMime,
      sizeBytes: file.size,
      source: MediaSource.UPLOADED,
      createdBy: userId,
      folderId: folderId ?? null,
    });
  }

  /**
   * Move a single asset to a folder (or to root if folderId=null).
   */
  async move(id: string, groupId: string, folderId: string | null) {
    const asset = await this.mediaAssetModel.findOne({
      where: { id, groupId },
    });
    if (!asset) throw new NotFoundException('Média nem található.');
    await asset.update({ folderId });
    return asset;
  }

  /**
   * Move multiple assets to a folder at once.
   */
  async bulkMove(assetIds: string[], groupId: string, folderId: string | null) {
    const [affectedCount] = await this.mediaAssetModel.update(
      { folderId },
      { where: { id: assetIds, groupId } },
    );
    return { moved: affectedCount };
  }

  async delete(id: string, groupId: string) {
    const asset = await this.mediaAssetModel.findOne({
      where: { id, groupId },
    });
    if (!asset) throw new NotFoundException('Média nem található.');
    // TODO: delete from Supabase Storage too
    await asset.destroy();
    return { deleted: true };
  }

  /**
   * Merge campaign-level overrides over the brand-level `visualReferences`.
   * Only defined fields on the override clobber the base — undefined/missing
   * fields fall through to the brand default. Tag-array overrides replace
   * (rather than concat) the base list: "the campaign said exactly these".
   */
  private mergeVisualOverrides(
    baseConfig: Record<string, any>,
    overrides: {
      imageStyle?: string;
      moodKeywords?: string[];
      avoid?: string[];
      styleNotes?: string;
      paletteMood?: string;
    },
  ): Record<string, any> {
    const baseVisual = (baseConfig.visualReferences ?? {}) as Record<string, any>;
    const merged: Record<string, any> = { ...baseVisual };

    if (overrides.imageStyle !== undefined) merged.imageStyle = overrides.imageStyle;
    if (overrides.moodKeywords !== undefined) merged.moodKeywords = overrides.moodKeywords;
    if (overrides.avoid !== undefined) merged.avoid = overrides.avoid;
    if (overrides.styleNotes !== undefined) merged.styleNotes = overrides.styleNotes;
    if (overrides.paletteMood !== undefined) merged.paletteMood = overrides.paletteMood;

    return { ...baseConfig, visualReferences: merged };
  }

  /**
   * Ask an LLM to craft a DALL-E prompt. The brand's `visualReferences`
   * dictates the aesthetic — crucial because without it DALL-E defaults to
   * "futuristic hologram neon" for anything that even smells tech.
   */
  private async buildImagePrompt(
    postContent: string,
    brandConfig: Record<string, any>,
    context?: { groupId?: string; userId?: string },
  ): Promise<string> {
    const brand = brandConfig.brandContext ?? {};
    const audience = brandConfig.audience ?? {};
    const tone = brandConfig.toneProfile ?? {};
    const visual = brandConfig.visualReferences ?? {};
    const contentRules = brandConfig.contentPillars ?? [];

    const brandContext = [
      brand.description && `Cég: ${brand.description}`,
      brand.products?.length &&
        `Termékek/szolgáltatások: ${brand.products.join(', ')}`,
      audience.persona && `Célközönség: ${audience.persona}`,
      audience.ageRange && `Korosztály: ${audience.ageRange}`,
      contentRules.length &&
        `Tartalmi fókusz: ${contentRules.map((p: any) => p.name).join(', ')}`,
      tone.formality !== undefined &&
        `Formalitás: ${tone.formality > 60 ? 'formális' : tone.formality < 40 ? 'laza' : 'semleges'}`,
    ]
      .filter(Boolean)
      .join('. ');

    // Visual identity fields — now filled in via the Brand Identity UI.
    const imageStyle = visual.imageStyle as string | undefined;
    const moodKeywords = Array.isArray(visual.moodKeywords)
      ? (visual.moodKeywords as string[])
      : [];
    const avoidList = Array.isArray(visual.avoid)
      ? (visual.avoid as string[])
      : [];
    const colors = Array.isArray(visual.colors)
      ? (visual.colors as string[])
      : [];
    const paletteMoodDescription = getPaletteMoodDescription(
      visual.paletteMood as string | undefined,
    );

    // Palette handling — two independent signals that can both be present:
    //   1. A curated palette-mood preset (warm_pastel / earthy / etc.) → gets
    //      baked into a specific English color-family description.
    //   2. The brand's explicit `colors` hex array → passed as _inspiration_,
    //      not a strict constraint. DALL-E treats hex as fuzzy anyway.
    const paletteLine = paletteMoodDescription
      ? `Use a ${paletteMoodDescription}${
          colors.length
            ? ` Brand palette reference (use as inspiration, not strictly): ${colors.join(', ')}.`
            : ''
        }`
      : colors.length
        ? `Brand palette reference (use as inspiration, not strictly): ${colors.join(', ')}.`
        : null;

    const visualContext = [
      imageStyle && `Preferred visual style: ${imageStyle}.`,
      moodKeywords.length &&
        `Mood keywords: ${moodKeywords.join(', ')}.`,
      paletteLine,
      visual.styleNotes && `Style notes: ${visual.styleNotes}.`,
      avoidList.length &&
        `STRICTLY avoid the following aesthetic elements: ${avoidList.join(', ')}.`,
    ]
      .filter(Boolean)
      .join(' ');

    const systemPrompt = `Te egy képi prompt író AI vagy. A feladatod: a megadott social media poszt szövegéhez és a brand kontextushoz illő DALL-E képgenerálási promptot írni angolul.

Szabályok:
- A prompt legyen konkrét és vizuálisan leíró.
- A márka "Preferred visual style" mezőjét VEDD KOMOLYAN — ha "photographic", akkor valódi fotó legyen (nem rendering), ha "illustrated", akkor grafika (nem 3D render).
- NE tartalmazzon szöveget/betűket a képen.
- FONTOS DEFAULT ELLENI SZABÁLY: A modell alapból "futuristic / hologram / neon / glowing dashboard / cyberpunk" stílusra tér — ezt CSAK AKKOR használd, ha a poszt kifejezetten a jövőről vagy tech-vizualizációról szól. Egyéb esetekben válassz hangulatba illő stílust: természetes fotó, szerkesztőségi illusztráció, életkép, termékfotó, minimál flat design.
- Változatosság: ne minden poszt ugyanolyan jellegű legyen, még ha a brand is ugyanaz.
- Max 200 szó, angolul, csak a promptot add vissza.`;

    const userPrompt = `Brand kontextus: ${brandContext || 'Nincs megadva'}

${visualContext ? `Vizuális irány: ${visualContext}` : 'Vizuális irány nincs megadva — válassz a poszt hangulatához illő természetes stílust.'}

Poszt szövege: "${postContent.slice(0, 500)}"

Írj egy DALL-E promptot ehhez a poszthoz!`;

    const result = await this.aiService.generateText(
      systemPrompt,
      userPrompt,
      context,
    );

    return (
      result ??
      `Professional social media post image. Context: "${postContent.slice(0, 200)}". Style: natural, editorial, approachable. Avoid futuristic or neon aesthetics. No text in the image.`
    );
  }

  private async uploadToStorage(
    groupId: string,
    sourceUrl: string,
  ): Promise<string> {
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

    const { data: publicData } = this.supabase.storage
      .from('media')
      .getPublicUrl(filename);
    return publicData.publicUrl;
  }

  private async uploadBufferToStorage(
    groupId: string,
    buffer: Buffer,
    originalName: string,
    mimeType: string,
  ): Promise<string> {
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

    const { data: publicData } = this.supabase.storage
      .from('media')
      .getPublicUrl(filename);
    return publicData.publicUrl;
  }
}
