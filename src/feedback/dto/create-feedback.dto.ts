import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';

export enum FeedbackCategory {
  FEEDBACK = 'feedback',
  FEATURE_REQUEST = 'feature_request',
  ISSUE = 'issue',
  OTHER = 'other',
}

export class CreateFeedbackDto {
  @ApiProperty({ enum: FeedbackCategory, example: FeedbackCategory.FEEDBACK })
  @IsEnum(FeedbackCategory)
  category: FeedbackCategory;

  @ApiProperty({ example: 'I would love to see dark mode support', maxLength: 500 })
  @IsString()
  @MaxLength(500)
  message: string;

  @ApiPropertyOptional({ example: '/dashboard' })
  @IsOptional()
  @IsString()
  pageUrl?: string;
}
