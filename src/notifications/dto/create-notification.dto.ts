import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { NotificationCategory } from '../notification.model';

export class CreateNotificationDto {
  @ApiProperty({ example: 'uuid' })
  @IsUUID()
  orgId: string;

  @ApiPropertyOptional({ description: 'If set, only this user sees the notification' })
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({ description: 'If set, only group members see the notification' })
  @IsOptional()
  @IsUUID()
  groupId?: string;

  @ApiProperty({ enum: NotificationCategory })
  @IsEnum(NotificationCategory)
  category: NotificationCategory;

  @ApiProperty({ example: 'device_paired.title', description: 'Translation key for the title' })
  @IsString()
  @MaxLength(100)
  titleKey: string;

  @ApiPropertyOptional({ example: { name: 'Lobby' }, description: 'Variables for title interpolation' })
  @IsOptional()
  @IsObject()
  titleVars?: Record<string, string>;

  @ApiPropertyOptional({ example: 'device_paired.body', description: 'Translation key for the body' })
  @IsOptional()
  @IsString()
  bodyKey?: string;

  @ApiPropertyOptional({ example: {}, description: 'Variables for body interpolation' })
  @IsOptional()
  @IsObject()
  bodyVars?: Record<string, string>;

  @ApiPropertyOptional({ example: { deviceId: 'uuid' } })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
