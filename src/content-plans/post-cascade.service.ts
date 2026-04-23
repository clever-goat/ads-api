import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op, Transaction } from 'sequelize';
import { Post, PostStatus } from '../posts/post.model';
import { PostRevision, ChangeType } from '../posts/post-revision.model';

export interface CascadeCounts {
  deleted: number;
  canceled: number;
  nullified: number;
  regenerateQueued: number;
}

/**
 * Primitives for cascading post changes when a campaign is edited, paused,
 * archived, or deleted. Every destructive operation lives here so that the
 * edit-preview (dry run), the real update path, and the delete flow all
 * produce identical behavior.
 *
 * None of these functions warn or confirm — that's the caller's job. They
 * only touch posts whose IDs are explicitly passed in.
 */
@Injectable()
export class PostCascadeService {
  private readonly logger = new Logger(PostCascadeService.name);

  constructor(
    @InjectModel(Post) private readonly postModel: typeof Post,
    @InjectModel(PostRevision)
    private readonly revisionModel: typeof PostRevision,
  ) {}

  /**
   * Hard-delete the given posts. Use only for `planned` / `draft` posts —
   * anything with a lifecycle (`needs_review` / `approved` / `scheduled`)
   * should be canceled instead so there's an audit trail.
   */
  async deletePostsByIds(
    ids: string[],
    reason: string,
    editorUserId?: string | null,
    transaction?: Transaction,
  ): Promise<number> {
    if (ids.length === 0) return 0;
    // Write a farewell revision for each post — gives us a trace of WHY it
    // disappeared, since the posts table itself won't have the row anymore.
    await this.revisionModel.bulkCreate(
      ids.map((postId) => ({
        postId,
        changeType: ChangeType.AUTO_FIX,
        snapshot: null,
        diff: { cascade: 'deleted', reason },
        editorUserId: editorUserId ?? null,
      })),
      { transaction },
    );
    const count = await this.postModel.destroy({
      where: { id: { [Op.in]: ids } },
      transaction,
    });
    this.logger.log(`Cascade-deleted ${count} posts (${reason})`);
    return count;
  }

  /**
   * Move the given posts to `canceled` status. Preserves the row + audit
   * trail. Use for `needs_review` / `approved` / `scheduled` posts.
   */
  async cancelPostsByIds(
    ids: string[],
    reason: string,
    editorUserId?: string | null,
    transaction?: Transaction,
  ): Promise<number> {
    if (ids.length === 0) return 0;

    // Snapshot current state before cancelling so the revision has context.
    const posts = await this.postModel.findAll({
      where: { id: { [Op.in]: ids } },
      transaction,
    });

    const [count] = await this.postModel.update(
      { status: PostStatus.CANCELED },
      { where: { id: { [Op.in]: ids } }, transaction },
    );

    await this.revisionModel.bulkCreate(
      posts.map((p) => ({
        postId: p.id,
        changeType: ChangeType.AUTO_FIX,
        snapshot: { previousStatus: p.status },
        diff: { cascade: 'canceled', reason, previousStatus: p.status },
        editorUserId: editorUserId ?? null,
      })),
      { transaction },
    );

    this.logger.log(`Cascade-canceled ${count} posts (${reason})`);
    return count;
  }

  /**
   * Null out `contentPlanId` on the given posts (keeping the rows). Used
   * for `published` posts when their campaign is hard-deleted — the post
   * itself must live on (it's already out in the world + backs analytics),
   * but the parent pointer goes away.
   */
  async nullifyContentPlanId(
    ids: string[],
    reason: string,
    editorUserId?: string | null,
    transaction?: Transaction,
  ): Promise<number> {
    if (ids.length === 0) return 0;

    const [count] = await this.postModel.update(
      { contentPlanId: null },
      { where: { id: { [Op.in]: ids } }, transaction },
    );

    await this.revisionModel.bulkCreate(
      ids.map((postId) => ({
        postId,
        changeType: ChangeType.AUTO_FIX,
        snapshot: null,
        diff: { cascade: 'nullified_content_plan', reason },
        editorUserId: editorUserId ?? null,
      })),
      { transaction },
    );

    this.logger.log(`Nullified contentPlanId on ${count} posts (${reason})`);
    return count;
  }

  /**
   * Move `draft` and `needs_review` posts back to `planned` so the worker
   * picks them up again with the updated rules / brand identity.
   * See A2 / A3 / A10 in docs/manual/campaign-edit-delete.md.
   */
  async resetPostsToPlanned(
    contentPlanId: string,
    reason: string,
    editorUserId?: string | null,
    transaction?: Transaction,
  ): Promise<number> {
    const targets = await this.postModel.findAll({
      where: {
        contentPlanId,
        status: {
          [Op.in]: [PostStatus.DRAFT, PostStatus.NEEDS_REVIEW],
        },
      },
      transaction,
    });
    if (targets.length === 0) return 0;

    const ids = targets.map((p) => p.id);
    await this.postModel.update(
      { status: PostStatus.PLANNED, contentText: null, generatedAt: null },
      { where: { id: { [Op.in]: ids } }, transaction },
    );

    await this.revisionModel.bulkCreate(
      targets.map((p) => ({
        postId: p.id,
        changeType: ChangeType.REGENERATED,
        snapshot: { previousStatus: p.status, previousContent: p.contentText },
        diff: { cascade: 'reset_to_planned', reason },
        editorUserId: editorUserId ?? null,
      })),
      { transaction },
    );

    this.logger.log(
      `Reset ${targets.length} posts to planned for re-generation (${reason})`,
    );
    return targets.length;
  }
}
