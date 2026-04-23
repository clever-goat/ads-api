import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsArray,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

/**
 * Per-call visual overrides — e.g. coming from a Content Plan's
 * `rules.visualOverrides`. Any field present here wins over the
 * brand-level `visualReferences`. Declared as a class so Swagger/codegen
 * picks up the shape.
 */
export class VisualOverridesDto {
  @ApiPropertyOptional({
    description:
      'Preferred visual style (photographic, illustrated, minimal, lifestyle, editorial, flat, mixed).',
  })
  @IsOptional()
  @IsString()
  imageStyle?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Mood keywords (e.g. warm, authentic, festive).',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  moodKeywords?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Strictly avoid these visual elements (e.g. neon, hologram).',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  avoid?: string[];

  @ApiPropertyOptional({ description: 'Free-form style notes.' })
  @IsOptional()
  @IsString()
  styleNotes?: string;

  @ApiPropertyOptional({
    description:
      'Curated palette mood id (warm_pastel, earthy, cool_coastal, bold_contrast, monochrome, neutral).',
  })
  @IsOptional()
  @IsString()
  paletteMood?: string;
}

export class GenerateImageDto {
  @ApiProperty({ description: 'Post content to generate image for' })
  @IsString()
  postContent: string;

  @ApiPropertyOptional({ description: 'Optional custom prompt override' })
  @IsOptional()
  @IsString()
  customPrompt?: string;

  @ApiPropertyOptional({
    description: 'Folder ID to store the generated image in',
  })
  @IsOptional()
  @IsString()
  folderId?: string;

  @ApiPropertyOptional({
    type: VisualOverridesDto,
    description:
      'Campaign / call level visual overrides (merged over brand visualReferences).',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => VisualOverridesDto)
  visualOverrides?: VisualOverridesDto;
}
