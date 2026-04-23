import { Module, Global } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { AdminAuditLog } from './admin-audit-log.model';
import { AdminAuditService } from './admin-audit.service';

/**
 * Global so any service can inject AdminAuditService without each module
 * wiring it up individually.
 */
@Global()
@Module({
  imports: [SequelizeModule.forFeature([AdminAuditLog])],
  providers: [AdminAuditService],
  exports: [AdminAuditService, SequelizeModule],
})
export class AdminAuditModule {}
