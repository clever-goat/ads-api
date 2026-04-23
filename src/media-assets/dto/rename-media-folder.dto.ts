import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class RenameMediaFolderDto {
  @ApiProperty({ example: 'Nyári kampány képek' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;
}
