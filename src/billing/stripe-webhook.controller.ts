import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Logger,
  Post,
  Req,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { StripeService } from './stripe.service';
import { StripeWebhookHandlers } from './stripe-webhook.handlers';

/**
 * Stripe webhook receiver. Mounted at /webhooks/stripe.
 *
 * NOTE: Stripe requires the **raw** request body for signature verification.
 * The Express body parser must be disabled for this route — see main.ts.
 */
@ApiExcludeController()
@Controller('webhooks/stripe')
export class StripeWebhookController {
  private readonly logger = new Logger(StripeWebhookController.name);

  constructor(
    private readonly stripeService: StripeService,
    private readonly handlers: StripeWebhookHandlers,
  ) {}

  @Post()
  @HttpCode(200)
  async handle(
    @Req() req: Request,
    @Headers('stripe-signature') signature: string,
  ) {
    if (!signature) {
      throw new BadRequestException('Missing stripe-signature header');
    }

    // body-parser.raw() places the Buffer directly on req.body for this route.
    // (See main.ts — raw parser is mounted before json parser, scoped to /webhooks/stripe.)
    const rawBody = req.body as Buffer | undefined;
    if (!rawBody || !Buffer.isBuffer(rawBody)) {
      throw new BadRequestException(
        'Missing raw body — Express raw body must be enabled for /webhooks/stripe',
      );
    }

    let event;
    try {
      event = this.stripeService.constructWebhookEvent(rawBody, signature);
    } catch (err) {
      this.logger.warn(`Stripe webhook signature verification failed: ${(err as Error).message}`);
      throw new BadRequestException('Invalid Stripe signature');
    }

    this.logger.log(`Received Stripe event ${event.id} (${event.type})`);

    try {
      await this.handlers.handle(event);
    } catch (err) {
      // Return 500 so Stripe retries — but log the error
      this.logger.error(`Webhook handler threw for ${event.id}: ${(err as Error).message}`);
      throw err;
    }

    return { received: true };
  }
}
