import { Injectable } from '@nestjs/common';
import { BillingService } from '../billing/billing.service';

@Injectable()
export class UsageService {
  constructor(private readonly billing: BillingService) {}

  async getUsage(groupId: string, userId: string) {
    return this.billing.getUsageSummary(groupId);
  }
}
