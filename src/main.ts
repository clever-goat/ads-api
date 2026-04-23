import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import json from 'body-parser';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bodyParser: false });

  // Security HTTP headers (X-Frame-Options, X-Content-Type-Options, HSTS, …).
  // `contentSecurityPolicy: false` because this is a pure JSON API — CSP only
  // matters for HTML responses, and Swagger UI needs inline-script execution.
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  // Stripe webhook needs the raw request body for signature verification.
  // Mount the raw parser BEFORE the JSON parser, scoped to the webhook path.
  app.use('/webhooks/stripe', json.raw({ type: 'application/json', limit: '5mb' }));

  app.use(json.json({ limit: '10mb' }));
  app.use(json.urlencoded({ limit: '10mb', extended: true }));

  const configService = app.get(ConfigService);
  const corsOrigin = configService.get<string>('CORS_ORIGIN') ?? 'http://localhost:3001';
  app.enableCors({
    origin: corsOrigin,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Organization-Id', 'X-Group-Id'],
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
      transform: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Goat Pilot API')
    .setDescription('AI-first social media content platform API')
    .setVersion('1.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'supabase-jwt',
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api', app, document);

  const port = configService.get<number>('PORT') ?? 3000;

  app.enableShutdownHooks();

  await app.listen(port);
  console.log(`Goat Pilot API running on http://localhost:${port}`);
  console.log(`Swagger docs: http://localhost:${port}/api`);
}

bootstrap();
