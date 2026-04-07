import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class ChatMessageDto {
  @ApiProperty({ example: 'Legyen rövidebb és direktebb' })
  @IsString()
  @IsNotEmpty()
  message: string;
}
