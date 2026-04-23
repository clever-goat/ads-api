/**
 * Social token encryption key rotation script.
 *
 * Re-encrypts every `social_connections.access_token` and `refresh_token`
 * under the current `SOCIAL_TOKEN_ENCRYPTION_CURRENT_VERSION`. Rows already
 * encrypted under that version are left alone (idempotent — safe to re-run).
 *
 * Prerequisite: the operator must have generated a new key, set
 * `SOCIAL_TOKEN_ENCRYPTION_KEY_V<n>` in the environment, and bumped
 * `SOCIAL_TOKEN_ENCRYPTION_CURRENT_VERSION` to `<n>`. The previous
 * version's env var must also still be present so the script can decrypt
 * the existing rows.
 *
 * Usage:
 *   npm run tokens:rotate                     # re-encrypt all rows
 *   npm run tokens:rotate -- --dry            # list, don't write
 *   npm run tokens:rotate -- --batch=100      # custom batch size (default 500)
 *
 * The script is read-write-safe with the running app:
 * - New writes already go through the current-version key
 * - In-flight reads of legacy rows use the legacy key path
 * - If someone mutates a row between our SELECT and UPDATE, we check
 *   `updatedAt` to avoid clobbering a newer value
 *
 * See docs/manual/security.md#token-encryption-key-rotation for context.
 */

import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/sequelize';
import { AppModule } from '../src/app.module';
import { SocialConnection } from '../src/social-connections/social-connection.model';
import { EncryptionService } from '../src/social-connections/encryption.service';

const DEFAULT_BATCH = 500;

interface Args {
  dryRun: boolean;
  batch: number;
}

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const args: Args = { dryRun: false, batch: DEFAULT_BATCH };
  for (const a of argv) {
    if (a === '--dry') args.dryRun = true;
    else if (a.startsWith('--batch=')) args.batch = Number(a.split('=')[1]);
  }
  if (Number.isNaN(args.batch) || args.batch <= 0) args.batch = DEFAULT_BATCH;
  return args;
}

async function main() {
  const args = parseArgs();
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn', 'log'],
  });

  const encryption = app.get(EncryptionService);
  const model = app.get<typeof SocialConnection>(
    getModelToken(SocialConnection),
  );

  const currentVersion = encryption.getCurrentVersion();
  console.log(
    `\nRotating social_connections tokens to v${currentVersion}${args.dryRun ? ' (DRY RUN)' : ''}\n`,
  );

  const stats = {
    scanned: 0,
    alreadyCurrent: 0,
    reEncrypted: 0,
    errors: 0,
    emptyRows: 0,
  };

  let offset = 0;
  while (true) {
    const rows = await model.findAll({
      limit: args.batch,
      offset,
      order: [['createdAt', 'ASC']],
    });
    if (rows.length === 0) break;

    for (const row of rows) {
      stats.scanned++;

      const accessCurrent = row.accessToken
        ? encryption.isCurrentVersion(row.accessToken)
        : true;
      const refreshCurrent = row.refreshToken
        ? encryption.isCurrentVersion(row.refreshToken)
        : true;

      if (!row.accessToken && !row.refreshToken) {
        stats.emptyRows++;
        continue;
      }

      if (accessCurrent && refreshCurrent) {
        stats.alreadyCurrent++;
        continue;
      }

      try {
        const newAccess = row.accessToken
          ? encryption.encrypt(encryption.decrypt(row.accessToken))
          : null;
        const newRefresh = row.refreshToken
          ? encryption.encrypt(encryption.decrypt(row.refreshToken))
          : null;

        if (args.dryRun) {
          console.log(
            `  would re-encrypt ${row.id} (${row.platform}) — access=${row.accessToken ? 'yes' : 'no'}, refresh=${row.refreshToken ? 'yes' : 'no'}`,
          );
        } else {
          // Condition the UPDATE on updatedAt so a concurrent reconnect
          // (which writes a fresh already-current-version token) isn't
          // clobbered by our re-encryption of the stale value.
          const [affected] = await model.update(
            {
              accessToken: newAccess ?? row.accessToken,
              refreshToken: newRefresh ?? row.refreshToken,
            },
            {
              where: { id: row.id, updatedAt: row.updatedAt },
            },
          );
          if (affected === 0) {
            console.log(
              `  skipped ${row.id} — row changed mid-rotation (reconnect?), will be handled on next run`,
            );
          }
        }

        stats.reEncrypted++;
      } catch (err) {
        stats.errors++;
        console.error(
          `  ERROR on ${row.id} (${row.platform}): ${(err as Error).message}`,
        );
      }
    }

    offset += rows.length;
  }

  console.log('\n--- Summary ---');
  console.log(`  scanned:         ${stats.scanned}`);
  console.log(`  already current: ${stats.alreadyCurrent}`);
  console.log(`  re-encrypted:    ${stats.reEncrypted}`);
  console.log(`  empty rows:      ${stats.emptyRows}`);
  console.log(`  errors:          ${stats.errors}`);
  if (args.dryRun) {
    console.log('\n(DRY RUN — no DB writes were made.)');
  }

  await app.close();
  process.exit(stats.errors > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
