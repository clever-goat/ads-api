import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { AdminAuditLog } from './admin-audit-log.model';

export interface AdminAuditEntry {
  actorUserId: string | null;
  actorEmail?: string | null;
  /** `<resource>.<verb>` — e.g. `member.removed`, `organization.deleted`. */
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  organizationId?: string | null;
  groupId?: string | null;
  beforeState?: Record<string, unknown> | null;
  afterState?: Record<string, unknown> | null;
  metadata?: Record<string, unknown>;
}

/**
 * Append-only admin audit log. Distinct from `app_logs` (which is for
 * operational telemetry) — this table is meant to survive log rotation and
 * answer "who did this to whom, when?" questions in incident response and
 * GDPR access requests.
 *
 * Writes are fire-and-forget: a logging hiccup must never block the
 * underlying action (member remove, role change, etc.). Errors are logged
 * to the operational logger but the promise never rejects.
 */
@Injectable()
export class AdminAuditService {
  private readonly logger = new Logger(AdminAuditService.name);

  constructor(
    @InjectModel(AdminAuditLog)
    private readonly model: typeof AdminAuditLog,
  ) {}

  async record(entry: AdminAuditEntry): Promise<void> {
    try {
      await this.model.create({
        actorUserId: entry.actorUserId,
        actorEmail: entry.actorEmail ?? null,
        action: entry.action,
        targetType: entry.targetType ?? null,
        targetId: entry.targetId ?? null,
        organizationId: entry.organizationId ?? null,
        groupId: entry.groupId ?? null,
        beforeState: entry.beforeState ?? null,
        afterState: entry.afterState ?? null,
        metadata: entry.metadata ?? {},
      });
    } catch (err) {
      this.logger.error(
        `Failed to write admin audit log for action=${entry.action}: ${(err as Error).message}`,
      );
    }
  }
}
