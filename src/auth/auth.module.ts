import { Module } from '@nestjs/common';
import { SupabaseAuthGuard } from './guards/supabase-auth.guard';
import { OrgRoleGuard } from './guards/org-role.guard';

@Module({
  providers: [SupabaseAuthGuard, OrgRoleGuard],
  exports: [SupabaseAuthGuard, OrgRoleGuard],
})
export class AuthModule {}
