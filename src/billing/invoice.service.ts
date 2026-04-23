import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Invoice } from './invoice.model';
import { Group } from '../groups/group.model';

@Injectable()
export class InvoiceService {
  constructor(
    @InjectModel(Invoice)
    private readonly invoiceModel: typeof Invoice,
    @InjectModel(Group)
    private readonly groupModel: typeof Group,
  ) {}

  async listByGroup(groupId: string): Promise<Invoice[]> {
    const organizationId = await this.resolveOrganizationId(groupId);
    return this.invoiceModel.findAll({
      where: { organizationId },
      order: [['issuedAt', 'DESC'], ['createdAt', 'DESC']],
    });
  }

  async findOneForGroup(groupId: string, invoiceId: string): Promise<Invoice> {
    const organizationId = await this.resolveOrganizationId(groupId);
    const invoice = await this.invoiceModel.findOne({
      where: { id: invoiceId, organizationId },
    });
    if (!invoice) throw new NotFoundException('Invoice not found');
    return invoice;
  }

  private async resolveOrganizationId(groupId: string): Promise<string> {
    const group = await this.groupModel.findByPk(groupId);
    if (!group) throw new NotFoundException('Group not found');
    return group.organizationId;
  }
}
