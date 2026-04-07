import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { GroupRole } from '../group-member.model';

export class AddGroupMemberDto {
  @ApiProperty({ example: 'user-uuid-here' })
  @IsString()
  userId: string;

  @ApiPropertyOptional({ enum: GroupRole, default: GroupRole.EDITOR })
  @IsOptional()
  @IsEnum(GroupRole)
  role?: GroupRole;
}

export class UpdateGroupMemberRoleDto {
  @ApiProperty({ enum: GroupRole })
  @IsEnum(GroupRole)
  role: GroupRole;
}
