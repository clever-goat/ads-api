import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsIn } from 'class-validator';

export const TONE_PRESETS = ['professional', 'friendly', 'bold', 'educational', 'creative'] as const;
export type TonePreset = typeof TONE_PRESETS[number];

export class OnboardingSetupDto {
  @ApiProperty({ example: 'CleverGoat' })
  @IsString()
  @IsNotEmpty()
  organizationName: string;

  @ApiPropertyOptional({ example: 'marketing' })
  @IsString()
  @IsOptional()
  industry?: string;

  @ApiProperty({ example: 'Europe/Budapest' })
  @IsString()
  @IsNotEmpty()
  timezone: string;

  @ApiProperty({ example: 'Fő brand' })
  @IsString()
  @IsNotEmpty()
  projectName: string;

  @ApiProperty({ example: 'professional', enum: TONE_PRESETS })
  @IsString()
  @IsIn(TONE_PRESETS)
  tonePreset: TonePreset;

  @ApiPropertyOptional({ example: 'AI-first social media platform' })
  @IsString()
  @IsOptional()
  oneLiner?: string;
}
