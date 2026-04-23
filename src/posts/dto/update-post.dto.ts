import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsEnum, IsDateString, IsArray, IsUUID } from 'class-validator';

export class UpdatePostDto {
  @ApiPropertyOptional({ description: 'Post text content' })
  @IsOptional()
  @IsString()
  contentText?: string;

  @ApiPropertyOptional({ description: 'Target platforms', example: ['facebook', 'linkedin'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  platforms?: string[];

  @ApiPropertyOptional({ description: 'Topic (for planned posts)' })
  @IsOptional()
  @IsString()
  topic?: string;

  @ApiPropertyOptional({ description: 'Angle / hook (for planned posts)' })
  @IsOptional()
  @IsString()
  angle?: string;

  @ApiPropertyOptional({ description: 'New status', enum: ['draft', 'approved', 'scheduled', 'canceled'] })
  @IsOptional()
  @IsEnum(['draft', 'approved', 'scheduled', 'canceled'])
  status?: string;

  @ApiPropertyOptional({ description: 'Schedule date-time (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  scheduledFor?: string;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Attached media asset ID (null to remove)' })
  @IsOptional()
  @IsUUID()
  mediaAssetId?: string | null;
}
