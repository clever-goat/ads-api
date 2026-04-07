import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsString, IsIn, IsOptional, IsUUID } from 'class-validator';

export class GeneratePostDto {
  @ApiProperty({ example: 'classic', enum: ['classic', 'chat'] })
  @IsIn(['classic', 'chat'])
  mode: 'classic' | 'chat';

  @ApiProperty({ example: 'uuid' })
  @IsUUID()
  contentPlanId: string;

  @ApiProperty({ example: 'linkedin', enum: ['facebook', 'linkedin'] })
  @IsString()
  @IsNotEmpty()
  platform: string;

  @ApiProperty({ example: 'Új termék launch a jövő héten' })
  @IsString()
  @IsNotEmpty()
  prompt: string;

  @ApiPropertyOptional({ example: 'professional' })
  @IsOptional()
  @IsString()
  tone?: string;

  @ApiPropertyOptional({ example: 'medium', enum: ['short', 'medium', 'long'] })
  @IsOptional()
  @IsIn(['short', 'medium', 'long'])
  length?: string;
}
