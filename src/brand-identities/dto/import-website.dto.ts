import { ApiProperty } from '@nestjs/swagger';
import { IsUrl, IsNotEmpty } from 'class-validator';

export class ImportWebsiteDto {
  @ApiProperty({ example: 'https://clevergoat.com' })
  @IsUrl()
  @IsNotEmpty()
  url: string;
}
