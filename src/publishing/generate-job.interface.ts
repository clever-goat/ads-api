export interface GenerateJobData {
  postId: string; // existing planned post to fill
  groupId: string;
  contentPlanId: string;
  brandIdentityId: string;
  platform: string;
  scheduledFor: string; // ISO date — when the post should be published
  userId: string;
}
