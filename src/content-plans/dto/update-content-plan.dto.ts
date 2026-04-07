import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional, IsObject, IsIn, IsArray, IsDateString } from 'class-validator';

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

  @ApiPropertyOptional({ enum: ['awareness', 'education', 'conversion', 'engagement', 'launch', 'general'] })
  @IsOptional()
  @IsIn(['awareness', 'education', 'conversion', 'engagement', 'launch', 'general'])
  goal?: string;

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

  @ApiPropertyOptional({ example: '2026-04-07' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDateString()
  endDate?: string;
}
