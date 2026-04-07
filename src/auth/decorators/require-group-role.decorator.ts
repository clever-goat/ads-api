import { SetMetadata } from '@nestjs/common';
import { GroupRole } from '../../groups/group-member.model';

export const GROUP_ROLES_KEY = 'group_roles';
export const RequireGroupRole = (...roles: GroupRole[]) => SetMetadata(GROUP_ROLES_KEY, roles);
