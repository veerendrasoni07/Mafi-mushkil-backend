"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PromotionController = void 0;
const promotion_model_1 = require("./promotion.model");
const response_1 = require("../../shared/utils/response");
const query_1 = require("../../shared/utils/query");
class PromotionController {
    static async getPromotions(req, res) {
        try {
            const now = new Date();
            const { page, limit, skip } = (0, query_1.parsePagination)(req.query, 20, 50);
            const filter = {
                isActive: true,
                $or: [
                    { validUntil: null },
                    { validUntil: { $exists: false } },
                    { validUntil: { $gt: now } },
                ],
            };
            const [promotions, total] = await Promise.all([
                promotion_model_1.PromotionModel.find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limit)
                    .lean(),
                promotion_model_1.PromotionModel.countDocuments(filter),
            ]);
            (0, response_1.sendSuccess)(res, promotions, undefined, 200, (0, query_1.buildPaginationMeta)(total, page, limit));
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
}
exports.PromotionController = PromotionController;
