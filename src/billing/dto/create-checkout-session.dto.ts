import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';

export class CreateCheckoutSessionDto {
  @ApiProperty({ enum: ['starter', 'pro', 'agency'], example: 'pro' })
  @IsIn(['starter', 'pro', 'agency'])
  tier: 'starter' | 'pro' | 'agency';

  @ApiProperty({ enum: ['month', 'year'], example: 'month' })
  @IsIn(['month', 'year'])
  billingInterval: 'month' | 'year';

  @ApiPropertyOptional({ description: 'Override default success URL' })
  @IsOptional()
  @IsString()
  successUrl?: string;

  @ApiPropertyOptional({ description: 'Override default cancel URL' })
  @IsOptional()
  @IsString()
  cancelUrl?: string;
}
