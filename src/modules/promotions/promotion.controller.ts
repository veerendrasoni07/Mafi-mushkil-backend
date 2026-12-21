import { Request, Response } from 'express';
import { PromotionModel } from './promotion.model';
import { sendSuccess, sendError } from '../../shared/utils/response';
import { buildPaginationMeta, parsePagination } from '../../shared/utils/query';

export class PromotionController {
  static async getPromotions(req: Request, res: Response): Promise<void> {
    try {
      const now = new Date();
      const { page, limit, skip } = parsePagination(req.query, 20, 50);

      const filter = {
        isActive: true,
        $or: [
          { validUntil: null },
          { validUntil: { $exists: false } },
          { validUntil: { $gt: now } },
        ],
      };

      const [promotions, total] = await Promise.all([
        PromotionModel.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        PromotionModel.countDocuments(filter),
      ]);

      sendSuccess(res, promotions, undefined, 200, buildPaginationMeta(total, page, limit));
    } catch (err: any) {
      sendError(res, 'FETCH_FAILED', err.message, 500);
    }
  }
}
