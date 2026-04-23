import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsString,
  IsOptional,
  IsObject,
  IsIn,
  IsArray,
  IsDateString,
} from 'class-validator';

export class CreateContentPlanDto {
  @ApiProperty({ example: 'Heti LinkedIn gondolat' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: ['linkedin', 'facebook'], type: [String] })
  @IsArray()
  @IsString({ each: true })
  platforms: string[];

  @ApiPropertyOptional({
    example: 'semi_auto',
    enum: ['semi_auto', 'autopilot'],
  })
  @IsOptional()
  @IsIn(['semi_auto', 'autopilot'])
  publishMode?: string;

  @ApiPropertyOptional({
    example: 'awareness',
    enum: [
      'awareness',
      'education',
      'conversion',
      'engagement',
      'launch',
      'general',
    ],
    description: 'Campaign goal — shapes AI topic planning strategy',
  })
  @IsOptional()
  @IsIn([
    'awareness',
    'education',
    'conversion',
    'engagement',
    'launch',
    'general',
  ])
  goal?: string;

  @ApiPropertyOptional({
    example: 'manual',
    enum: ['manual', 'intelligent'],
    description:
      'manual = user-defined cadence; intelligent = AI decides timing (Pro+)',
  })
  @IsOptional()
  @IsIn(['manual', 'intelligent'])
  schedulingMode?: string;

  @ApiPropertyOptional({
    example: {
      postsPerDay: 2,
      activeDays: [0, 1, 2, 3, 4],
      activeHours: { start: '09:00', end: '17:00' },
    },
  })
  @IsOptional()
  @IsObject()
  cadence?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: {
      topics: [{ name: 'Iparági trendek', weight: 40 }],
      excludeTopics: ['politika'],
      style: 'Rövid, ütős',
      length: 'medium',
      variety: { noRepeatDays: 14, maxConsecutiveSameType: 2 },
    },
  })
  @IsOptional()
  @IsObject()
  rules?: Record<string, unknown>;

  @ApiPropertyOptional({
    example: 'none',
    enum: ['none', 'ai', 'random_from_folders'],
    description:
      'Image sourcing mode: none, ai (DALL-E per post), or random from selected folders',
  })
  @IsOptional()
  @IsIn(['none', 'ai', 'random_from_folders'])
  imageMode?: string;

  @ApiPropertyOptional({
    example: ['folder-uuid-1', 'folder-uuid-2'],
    description:
      'Folder IDs to pick random images from (when imageMode = random_from_folders)',
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  imageFolderIds?: string[];

  @ApiPropertyOptional({
    example: '2026-04-07',
    description: 'Campaign start date',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Campaign end date (optional)',
  })
  @IsOptional()
  @IsDateString()
  endDate?: string;
}
