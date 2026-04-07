import { SetMetadata } from '@nestjs/common';
import { OrgRole } from '../../organizations/organization-member.model';

export const ROLES_KEY = 'roles';
export const RequireRole = (...roles: OrgRole[]) => SetMetadata(ROLES_KEY, roles);
