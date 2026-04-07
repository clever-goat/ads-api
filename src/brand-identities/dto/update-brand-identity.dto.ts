import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsObject, IsBoolean } from 'class-validator';

export class UpdateBrandIdentityDto {
  @ApiPropertyOptional({ example: 'Professional' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ example: 'AI-first social media platform' })
  @IsOptional()
  @IsString()
  oneLiner?: string;

  @ApiPropertyOptional({
    example: {
      brandContext: { description: 'Cég leírás', products: ['szolgáltatás 1'] },
      toneProfile: { humor: 50, formality: 30, enthusiasm: 75 },
    },
    description: 'Partial config update — deep merged with existing config',
  })
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}
