/**
 * Manual trigger for the generate-post pipeline.
 *
 * Normally `BatchGeneratorService` runs every 5 minutes and only picks up
 * planned posts whose `scheduledFor` is within the next 48 hours. For testing
 * (or just to "see the AI work without waiting"), this script enqueues
 * generate-post jobs for ANY planned post — no time horizon filter.
 *
 * It does NOT bypass the worker: jobs go through the same `generate-post`
 * BullMQ queue, processed by `GeneratePostWorker`. The flow afterwards is
 * unchanged: planned → needs_review (with full AI-generated body).
 *
 * Usage:
 *   npm run posts:force-generate                            # all planned posts
 *   npm run posts:force-generate -- --plan=<contentPlanId>  # only one content plan
 *   npm run posts:force-generate -- --post=<postId>         # only one post
 *   npm run posts:force-generate -- --dry                   # list, don't enqueue
 *
 * The `--plan` and `--post` filters can be combined; `--post` wins if both set.
 */

import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { getModelToken } from '@nestjs/sequelize';
import { getQueueToken } from '@nestjs/bullmq';
import { Op } from 'sequelize';
import { Queue } from 'bullmq';
import { AppModule } from '../src/app.module';
import { Post, PostStatus } from '../src/posts/post.model';
import { ContentPlan } from '../src/content-plans/content-plan.model';
import { QUEUE_GENERATE_POST } from '../src/publishing/publishing.constants';
import type { GenerateJobData } from '../src/publishing/generate-job.interface';

interface CliArgs {
  planId: string | null;
  postId: string | null;
  dryRun: boolean;
}

function parseArgs(): CliArgs {
  const args: CliArgs = { planId: null, postId: null, dryRun: false };
  for (const raw of process.argv.slice(2)) {
    if (raw === '--dry' || raw === '--dry-run') {
      args.dryRun = true;
    } else if (raw.startsWith('--plan=')) {
      args.planId = raw.slice('--plan='.length);
    } else if (raw.startsWith('--post=')) {
      args.postId = raw.slice('--post='.length);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs();

  console.log('Booting Nest application context…');
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });

  try {
    const postModel = app.get<typeof Post>(getModelToken(Post));
    const contentPlanModel = app.get<typeof ContentPlan>(getModelToken(ContentPlan));
    const generateQueue = app.get<Queue>(getQueueToken(QUEUE_GENERATE_POST));

    const where: Record<string, unknown> = { status: PostStatus.PLANNED };
    if (args.postId) {
      where.id = args.postId;
    } else if (args.planId) {
      where.contentPlanId = args.planId;
    }
    // We still require scheduledFor to be set — the worker uses it as the
    // publish anchor. Past-due planned posts are skipped (no point generating
    // for slots that already missed their window).
    where.scheduledFor = { [Op.gt]: new Date() };

    const planned = await postModel.findAll({ where, order: [['scheduledFor', 'ASC']] });

    if (planned.length === 0) {
      console.log('No matching planned posts found. Nothing to do.');
      return;
    }

    console.log(`Found ${planned.length} planned post(s):`);
    for (const p of planned) {
      console.log(
        `  - ${p.id}  ${p.platform.padEnd(10)}  ${p.scheduledFor?.toISOString() ?? '???'}  topic="${p.topic ?? '—'}"`,
      );
    }

    if (args.dryRun) {
      console.log('\n[--dry] Dry run requested — no jobs enqueued.');
      return;
    }

    // Resolve a real `userId` for each job. The worker writes UUID columns
    // (`post_revisions.editor_user_id`, `usage_events.user_id`) so we can't
    // pass a literal sentinel string. We use the content plan's creator —
    // attribution-wise that's the right choice anyway: the person who set
    // up the campaign is the one whose generations count toward usage.
    const planCreatorCache = new Map<string, string | null>();
    const resolveUser = async (contentPlanId: string): Promise<string | null> => {
      if (planCreatorCache.has(contentPlanId)) return planCreatorCache.get(contentPlanId)!;
      const plan = await contentPlanModel.findByPk(contentPlanId, { attributes: ['id', 'createdBy'] });
      const creator = plan?.createdBy ?? null;
      planCreatorCache.set(contentPlanId, creator);
      return creator;
    };

    let queued = 0;
    let skippedNoUser = 0;
    for (const post of planned) {
      const userId = await resolveUser(post.contentPlanId!);
      if (!userId) {
        console.warn(
          `  ⚠ Skipping post ${post.id}: content plan ${post.contentPlanId} has no createdBy — cannot attribute the generation.`,
        );
        skippedNoUser++;
        continue;
      }

      const data: GenerateJobData = {
        postId: post.id,
        groupId: post.groupId,
        contentPlanId: post.contentPlanId!,
        brandIdentityId: post.brandIdentityId,
        platform: post.platform,
        scheduledFor: post.scheduledFor!.toISOString(),
        userId,
      };

      // Same jobId convention as BatchGeneratorService — natural dedup if the
      // worker is already chewing through this post from a recent cron tick.
      await generateQueue.add('generate', data, { jobId: `gen-${post.id}` });
      queued++;
    }

    console.log(`\n✓ Enqueued ${queued} generate job(s) on the '${QUEUE_GENERATE_POST}' queue.`);
    if (skippedNoUser > 0) {
      console.log(`  (${skippedNoUser} skipped — no createdBy on the content plan.)`);
    }
    console.log('  The GeneratePostWorker will process them shortly.');
    console.log('  Watch the API logs (or the posts → status=needs_review transition) for progress.');
  } catch (err) {
    console.error('Script failed:', err);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}

void main();
