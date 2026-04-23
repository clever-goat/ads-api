import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsObject,
  IsIn,
  IsArray,
  IsDateString,
  IsUUID,
  IsBoolean,
} from 'class-validator';

export class UpdateContentPlanDto {
  @ApiPropertyOptional({ example: 'Heti LinkedIn gondolat' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ example: ['linkedin', 'facebook'], type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  platforms?: string[];

  @ApiPropertyOptional({ enum: ['semi_auto', 'autopilot'] })
  @IsOptional()
  @IsIn(['semi_auto', 'autopilot'])
  publishMode?: string;

  @ApiPropertyOptional({
    enum: [
      'awareness',
      'education',
      'conversion',
      'engagement',
      'launch',
      'general',
    ],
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

  @ApiPropertyOptional({ enum: ['manual', 'intelligent'] })
  @IsOptional()
  @IsIn(['manual', 'intelligent'])
  schedulingMode?: string;

  @ApiPropertyOptional({ enum: ['active', 'paused', 'archived'] })
  @IsOptional()
  @IsIn(['active', 'paused', 'archived'])
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  cadence?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  rules?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: ['none', 'ai', 'random_from_folders'] })
  @IsOptional()
  @IsIn(['none', 'ai', 'random_from_folders'])
  imageMode?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  imageFolderIds?: string[];

  @ApiPropertyOptional({ example: '2026-04-07' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({
    description: 'Switch the campaign to a different Brand Identity.',
  })
  @IsOptional()
  @IsUUID()
  brandIdentityId?: string;

  /**
   * If true, reset existing `draft` / `needs_review` posts back to `planned`
   * so the next generation cycle re-creates them with the new rules / BI.
   * See A2/A3/A10 in docs/manual/campaign-edit-delete.md.
   */
  @ApiPropertyOptional({
    description:
      'Regenerate existing drafts and needs_review posts with the new rules.',
  })
  @IsOptional()
  @IsBoolean()
  regenerateExistingDrafts?: boolean;

  /**
   * When true, the update is allowed to perform destructive cascades
   * (delete planned, cancel scheduled). Without this flag, if the change
   * would affect any post, the endpoint returns 412 with the impact list.
   */
  @ApiPropertyOptional({
    description:
      'Explicit opt-in for destructive cascades. Must be true after previewing the impact.',
  })
  @IsOptional()
  @IsBoolean()
  confirmDestructiveChanges?: boolean;

  /**
   * Only meaningful when transitioning to `paused`. If true, all
   * `scheduled` posts of this campaign are cancelled — the user chose
   * "pause + stop outgoing" instead of the default "pause, let scheduled
   * posts still publish".
   */
  @ApiPropertyOptional({
    description:
      'When pausing, also cancel every currently-scheduled post (default: false — scheduled posts still publish).',
  })
  @IsOptional()
  @IsBoolean()
  cancelScheduled?: boolean;
}
