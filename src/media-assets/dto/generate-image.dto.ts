import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsString, IsOptional } from 'class-validator';

export class GenerateImageDto {
  @ApiProperty({ description: 'Post content to generate image for' })
  @IsString()
  postContent: string;

  @ApiPropertyOptional({ description: 'Optional custom prompt override' })
  @IsOptional()
  @IsString()
  customPrompt?: string;
}
