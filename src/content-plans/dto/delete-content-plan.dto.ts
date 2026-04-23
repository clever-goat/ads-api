import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export class DeleteContentPlanDto {
  /**
   * What to do with images that live in the campaign's auto-created media
   * folder. `move_to_root` (default) keeps them but moves to "uncategorized";
   * `delete` removes the DB rows too (storage blobs may linger — separate
   * cleanup job). Published posts' images are preserved either way — they
   * live on the post rows that stay in the DB.
   */
  @ApiPropertyOptional({
    enum: ['move_to_root', 'delete'],
    default: 'move_to_root',
    description:
      'What to do with the campaign media folder contents. Default: move to root.',
  })
  @IsOptional()
  @IsIn(['move_to_root', 'delete'])
  mediaAction?: 'move_to_root' | 'delete';
}
