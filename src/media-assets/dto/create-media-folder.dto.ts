import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateMediaFolderDto {
  @ApiProperty({ example: 'Brand képek' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;
}
