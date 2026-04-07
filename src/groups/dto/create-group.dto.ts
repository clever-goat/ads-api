import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class CreateGroupDto {
  @ApiProperty({ example: 'Budapest Locations' })
  @IsString()
  @MinLength(2)
  name: string;
}
