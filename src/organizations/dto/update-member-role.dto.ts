import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';
import { OrgRole } from '../organization-member.model';

export class UpdateMemberRoleDto {
  @ApiProperty({ enum: OrgRole })
  @IsEnum(OrgRole)
  role: OrgRole;

  @ApiPropertyOptional({ description: 'If true, member gets access to all groups.' })
  @IsOptional()
  @IsBoolean()
  allGroups?: boolean;

  @ApiPropertyOptional({ description: 'Specific group IDs (when allGroups is false)', type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  groupIds?: string[];
}
