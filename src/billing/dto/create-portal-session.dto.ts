import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class CreatePortalSessionDto {
  @ApiPropertyOptional({ description: 'Where Stripe should send the user back to after the portal session' })
  @IsOptional()
  @IsString()
  returnUrl?: string;
}
