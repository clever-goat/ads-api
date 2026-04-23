import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { BillingProfile } from './billing-profile.model';
import { Group } from '../groups/group.model';
import { UpsertBillingProfileDto } from './dto/upsert-billing-profile.dto';

@Injectable()
export class BillingProfileService {
  constructor(
    @InjectModel(BillingProfile)
    private readonly profileModel: typeof BillingProfile,
    @InjectModel(Group)
    private readonly groupModel: typeof Group,
  ) {}

  async findByGroup(groupId: string): Promise<BillingProfile | null> {
    const organizationId = await this.resolveOrganizationId(groupId);
    return this.profileModel.findOne({ where: { organizationId } });
  }

  /**
   * Frontend pre-flight check before opening the Stripe Checkout flow.
   * Returns whether the org has a billing profile complete enough to bill —
   * if false, the frontend should open the BillingProfile modal.
   *
   * Kept symmetric with the gate inside `BillingCheckoutService.createCheckoutSession`,
   * which throws `BILLING_PROFILE_REQUIRED` as a safety net if the frontend
   * skips this check.
   */
  async getCheckoutReadiness(groupId: string): Promise<{
    ready: boolean;
    missingReason: 'no_profile' | null;
  }> {
    const profile = await this.findByGroup(groupId);
    if (!profile) {
      return { ready: false, missingReason: 'no_profile' };
    }
    return { ready: true, missingReason: null };
  }

  async upsertByGroup(groupId: string, dto: UpsertBillingProfileDto): Promise<BillingProfile> {
    const organizationId = await this.resolveOrganizationId(groupId);
    const existing = await this.profileModel.findOne({ where: { organizationId } });

    if (existing) {
      await existing.update(dto);
      return existing;
    }
    return this.profileModel.create({ ...dto, organizationId });
  }

  private async resolveOrganizationId(groupId: string): Promise<string> {
    const group = await this.groupModel.findByPk(groupId);
    if (!group) throw new NotFoundException('Group not found');
    return group.organizationId;
  }
}
