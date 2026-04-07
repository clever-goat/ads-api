import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { writeFileSync } from 'fs';
import { join } from 'path';
import { AppModule } from '../src/app.module';

async function exportSwagger() {
  console.log('Starting Swagger export...');

  let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;

  try {
    app = await NestFactory.create(AppModule, { logger: ['error'] });

    const config = new DocumentBuilder()
      .setTitle('Goat Pilot API')
      .setDescription('AI-first social media content platform API')
      .setVersion('1.0')
      .addBearerAuth(
        { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        'supabase-jwt',
      )
      .build();

    const document = SwaggerModule.createDocument(app, config);

    const outputPath = join(process.cwd(), 'openapi.json');
    writeFileSync(outputPath, JSON.stringify(document, null, 2));
    console.log(`✓ OpenAPI spec exported to ${outputPath}`);
  } catch (err) {
    console.error('Export failed:', err);
    process.exit(1);
  } finally {
    if (app) await app.close();
    process.exit(0);
  }
}

void exportSwagger();
