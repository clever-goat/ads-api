import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

// Role marker for crons that must run in exactly one process (e.g. token
// refresh, where concurrent refreshes would race to rotate the same token).
// Read by services via `process.env.APP_ROLE === 'worker'` guards.
process.env.APP_ROLE = 'worker';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);

  app.enableShutdownHooks();

  console.log('Goat Pilot Worker started — processing Bull queues');
}

bootstrap();
