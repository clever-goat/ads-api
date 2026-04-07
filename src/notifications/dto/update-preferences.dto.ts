import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsString, ValidateNested } from 'class-validator';

class PreferenceItemDto {
  @ApiProperty({ example: 'device_offline' })
  @IsString()
  category: string;

  @ApiProperty({ example: true })
  @IsBoolean()
  webEnabled: boolean;

  @ApiProperty({ example: false })
  @IsBoolean()
  emailEnabled: boolean;
}

export class UpdatePreferencesDto {
  @ApiProperty({ type: [PreferenceItemDto] })
  @ValidateNested({ each: true })
  @Type(() => PreferenceItemDto)
  preferences: PreferenceItemDto[];
}
