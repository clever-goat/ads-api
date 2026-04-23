import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Public representation of a SocialConnection.
 * NEVER includes accessToken or refreshToken — those stay server-side.
 */
export class SocialConnectionResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  declare id: string;

  @ApiProperty({ example: 'facebook' })
  declare platform: string;

  @ApiProperty({
    example: 'connected',
    enum: ['connected', 'expired', 'disconnected', 'error'],
  })
  declare status: string;

  @ApiProperty({ example: '123456789012345' })
  declare externalAccountId: string;

  @ApiPropertyOptional({ example: 'CleverGoat' })
  declare externalAccountName: string | null;

  @ApiPropertyOptional({ example: '2026-07-01T00:00:00.000Z' })
  declare tokenExpiresAt: string | null;

  @ApiPropertyOptional({ example: ['pages_manage_posts', 'pages_show_list'] })
  declare scopes: string[] | null;

  @ApiPropertyOptional({ example: '2026-04-10T12:00:00.000Z' })
  declare lastHealthCheck: string | null;

  @ApiProperty({ example: '2026-04-10T10:00:00.000Z' })
  declare createdAt: string;
}
