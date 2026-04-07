import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsEmail, IsEnum, IsOptional, IsString, IsBoolean } from 'class-validator';
import { OrgRole } from '../organization-member.model';

export class InviteMemberDto {
  @ApiProperty({ example: 'colleague@example.com' })
  @IsEmail()
  email: string;

  @ApiPropertyOptional({ enum: OrgRole, default: OrgRole.EDITOR })
  @IsOptional()
  @IsEnum(OrgRole)
  role?: OrgRole;

  @ApiPropertyOptional({ description: 'If true or omitted, member gets access to all groups. If false, use groupIds.', default: true })
  @IsOptional()
  @IsBoolean()
  allGroups?: boolean;

  @ApiPropertyOptional({ description: 'Specific group IDs to add the member to (only when allGroups is false)', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  groupIds?: string[];
}
