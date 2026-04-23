import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Put,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBadRequestResponse, ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import { SupabaseAuthGuard } from '../auth/guards/supabase-auth.guard';
import { BillingProfileService } from './billing-profile.service';
import { InvoiceService } from './invoice.service';
import { BillingCheckoutService } from './billing-checkout.service';
import { BillingoService, BillingoApiError, BillingoNotReadyError } from './billingo.service';
import { UpsertBillingProfileDto } from './dto/upsert-billing-profile.dto';
import { CreateCheckoutSessionDto } from './dto/create-checkout-session.dto';
import { CreatePortalSessionDto } from './dto/create-portal-session.dto';

@ApiTags('billing')
@Controller('groups/:groupId/billing')
@UseGuards(SupabaseAuthGuard)
@ApiBearerAuth('supabase-jwt')
export class BillingController {
  constructor(
    private readonly billingProfileService: BillingProfileService,
    private readonly invoiceService: InvoiceService,
    private readonly checkoutService: BillingCheckoutService,
    private readonly billingo: BillingoService,
  ) {}

  // ── Subscription state ──

  @Get('subscription')
  @ApiOperation({ summary: 'Get current subscription state for the org' })
  async getSubscription(@Param('groupId') groupId: string) {
    return this.checkoutService.getSubscriptionState(groupId);
  }

  // ── Checkout & portal ──

  @Post('checkout-session')
  @ApiOperation({
    summary: 'Create a Stripe Checkout session for upgrading',
    description:
      'Returns a Stripe-hosted Checkout URL. **Pre-condition:** the org must have a billing profile (`PUT /billing/profile`). If missing, this endpoint returns 400 with `code: BILLING_PROFILE_REQUIRED` — the frontend should open the BillingProfile modal in response.',
  })
  @ApiBadRequestResponse({
    description: 'BILLING_PROFILE_REQUIRED if no billing_profile, or invalid tier/interval combination',
  })
  async createCheckoutSession(
    @Param('groupId') groupId: string,
    @Body() dto: CreateCheckoutSessionDto,
  ) {
    return this.checkoutService.createCheckoutSession({
      groupId,
      tier: dto.tier,
      billingInterval: dto.billingInterval,
      successUrl: dto.successUrl,
      cancelUrl: dto.cancelUrl,
    });
  }

  @Post('portal-session')
  @ApiOperation({ summary: 'Create a Stripe Customer Portal session' })
  async createPortalSession(
    @Param('groupId') groupId: string,
    @Body() dto: CreatePortalSessionDto,
  ) {
    return this.checkoutService.createPortalSession({
      groupId,
      returnUrl: dto.returnUrl,
    });
  }

  // ── Billing profile (NAV / Billingo adatok) ──

  @Get('profile')
  @ApiOperation({ summary: 'Get billing profile (NAV invoice data)' })
  async getProfile(@Param('groupId') groupId: string) {
    return this.billingProfileService.findByGroup(groupId);
  }

  @Get('profile/checkout-readiness')
  @ApiOperation({
    summary: 'Check if the org has a billing profile complete enough for Stripe Checkout',
    description:
      'Pre-flight check used by the frontend before opening the upgrade flow. If `ready=false`, the frontend should open the BillingProfile modal. The `POST /checkout-session` endpoint enforces the same check as a safety net.',
  })
  async getCheckoutReadiness(@Param('groupId') groupId: string) {
    return this.billingProfileService.getCheckoutReadiness(groupId);
  }

  @Put('profile')
  @ApiOperation({ summary: 'Create or update billing profile' })
  async upsertProfile(
    @Param('groupId') groupId: string,
    @Body() dto: UpsertBillingProfileDto,
  ) {
    return this.billingProfileService.upsertByGroup(groupId, dto);
  }

  // ── Invoices ──

  @Get('invoices')
  @ApiOperation({ summary: 'List invoices for the organization' })
  async listInvoices(@Param('groupId') groupId: string) {
    return this.invoiceService.listByGroup(groupId);
  }

  @Get('invoices/:id/pdf')
  @ApiOperation({
    summary: 'Stream invoice PDF (Billingo proxy)',
    description:
      'Authenticates as the org member, looks up the local invoice, and proxies the PDF binary from Billingo. Returns 404 if the invoice is not yet issued (Billingo job still pending) and 503 if Billingo is still rendering the PDF (HTTP 202 from upstream — retry shortly).',
  })
  @ApiProduces('application/pdf')
  async getInvoicePdf(
    @Param('groupId') groupId: string,
    @Param('id') invoiceId: string,
    @Res() res: Response,
  ): Promise<void> {
    const invoice = await this.invoiceService.findOneForGroup(groupId, invoiceId);

    // Billingo issuance hasn't completed yet — the BullMQ worker hasn't run
    // (or is still retrying). The user should refresh shortly.
    if (!invoice.providerInvoiceId) {
      throw new NotFoundException({
        code: 'INVOICE_NOT_YET_ISSUED',
        message: 'A számla még generálódik. Próbáld újra pár perc múlva.',
      });
    }

    const billingoDocId = Number(invoice.providerInvoiceId);
    if (!Number.isInteger(billingoDocId) || billingoDocId <= 0) {
      // Should never happen — providerInvoiceId is set by InvoiceIssuerService
      // from the Billingo response, which is always a positive integer.
      throw new HttpException(
        `Invalid Billingo document id stored on invoice ${invoiceId}: "${invoice.providerInvoiceId}"`,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    let pdf: Buffer;
    try {
      pdf = await this.billingo.downloadDocument(billingoDocId);
    } catch (err) {
      if (err instanceof BillingoNotReadyError) {
        // 202 from Billingo — PDF is still being rendered server-side.
        // Tell the client to retry. We use 503 + Retry-After so browsers
        // and our frontend treat it as a transient state.
        res.setHeader('Retry-After', '5');
        throw new ServiceUnavailableException({
          code: 'INVOICE_PDF_NOT_READY',
          message: 'A PDF még generálódik a Billingo oldalán. Próbáld újra pár másodperc múlva.',
        });
      }
      if (err instanceof BillingoApiError) {
        throw new HttpException(
          `Billingo API error ${err.status}: ${err.message}`,
          HttpStatus.BAD_GATEWAY,
        );
      }
      throw err;
    }

    // Cache the rendered number on the URL so users can right-click → save-as
    // with a meaningful filename. Fall back to the local id if Billingo's
    // number is not yet stored (shouldn't happen, but defensive).
    const fileNameSafe = (invoice.providerInvoiceNumber ?? invoice.id).replace(/[/\\]/g, '-');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${fileNameSafe}.pdf"`);
    res.setHeader('Content-Length', String(pdf.length));
    // Tell intermediaries (and the browser back/forward cache) not to share
    // this between users — invoices are per-org confidential.
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(pdf);
  }
}
