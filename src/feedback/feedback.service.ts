import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Feedback } from './feedback.model';
import { CreateFeedbackDto } from './dto/create-feedback.dto';

@Injectable()
export class FeedbackService {
  constructor(
    @InjectModel(Feedback) private feedbackModel: typeof Feedback,
  ) {}

  async create(userId: string, dto: CreateFeedbackDto): Promise<Feedback> {
    return this.feedbackModel.create({
      userId,
      category: dto.category,
      message: dto.message,
      pageUrl: dto.pageUrl ?? null,
    });
  }
}
