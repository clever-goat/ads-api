import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsString,
  IsEnum,
  IsOptional,
  IsArray,
  IsDateString,
} from 'class-validator';

/**
 * Used internally by the OAuth callback handler to persist a new connection.
 * Not directly exposed to end-users (they trigger the OAuth flow, not manual creation).
 */
export class CreateSocialConnectionDto {
  @ApiProperty({ example: 'facebook', enum: ['facebook', 'linkedin'] })
  @IsEnum(['facebook', 'linkedin'])
  @IsNotEmpty()
  platform: string;

  @ApiProperty({ example: '123456789012345' })
  @IsString()
  @IsNotEmpty()
  externalAccountId: string;

  @ApiPropertyOptional({ example: 'CleverGoat' })
  @IsString()
  @IsOptional()
  externalAccountName?: string;

  @ApiProperty({
    description: 'Plaintext access token (will be encrypted before storage)',
  })
  @IsString()
  @IsNotEmpty()
  accessToken: string;

  @ApiPropertyOptional({
    description: 'Plaintext refresh token (will be encrypted before storage)',
  })
  @IsString()
  @IsOptional()
  refreshToken?: string;

  @ApiPropertyOptional({ example: '2026-07-01T00:00:00.000Z' })
  @IsDateString()
  @IsOptional()
  tokenExpiresAt?: string;

  @ApiPropertyOptional({ example: ['pages_manage_posts', 'pages_show_list'] })
  @IsArray()
  @IsOptional()
  scopes?: string[];
}
