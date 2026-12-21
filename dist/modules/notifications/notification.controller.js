"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationController = void 0;
const mongoose_1 = require("mongoose");
const notification_model_1 = require("./notification.model");
const response_1 = require("../../shared/utils/response");
const query_1 = require("../../shared/utils/query");
class NotificationController {
    static async getNotifications(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const userId = req.user.id;
            const userObjectId = mongoose_1.Types.ObjectId.isValid(userId) ? new mongoose_1.Types.ObjectId(userId) : null;
            const { page, limit, skip } = (0, query_1.parsePagination)(req.query, 20, 50);
            const filter = {
                $or: [
                    ...(userObjectId ? [{ recipientUserId: userObjectId }] : []),
                    { recipientUserId: userId },
                ],
            };
            const [notifications, total] = await Promise.all([
                notification_model_1.NotificationModel.find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limit)
                    .lean(),
                notification_model_1.NotificationModel.countDocuments(filter),
            ]);
            (0, response_1.sendSuccess)(res, notifications, undefined, 200, (0, query_1.buildPaginationMeta)(total, page, limit));
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async getUnreadCount(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const userId = req.user.id;
            const userObjectId = mongoose_1.Types.ObjectId.isValid(userId) ? new mongoose_1.Types.ObjectId(userId) : null;
            const count = await notification_model_1.NotificationModel.countDocuments({
                $or: [
                    ...(userObjectId ? [{ recipientUserId: userObjectId }] : []),
                    { recipientUserId: userId },
                ],
                isRead: false,
            });
            (0, response_1.sendSuccess)(res, { unreadCount: count });
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async markAsRead(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const id = req.params.id;
            if (!mongoose_1.Types.ObjectId.isValid(id)) {
                (0, response_1.sendError)(res, 'INVALID_ID', 'Invalid notification ID', 400);
                return;
            }
            const updated = await notification_model_1.NotificationModel.findOneAndUpdate({ _id: id, recipientUserId: new mongoose_1.Types.ObjectId(req.user.id) }, { isRead: true, readAt: new Date() }, { new: true });
            if (!updated) {
                (0, response_1.sendError)(res, 'NOT_FOUND', 'Notification not found', 404);
                return;
            }
            (0, response_1.sendSuccess)(res, updated);
        }
        catch (err) {
            (0, response_1.sendError)(res, 'UPDATE_FAILED', err.message, 500);
        }
    }
    static async markAllAsRead(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            await notification_model_1.NotificationModel.updateMany({ recipientUserId: new mongoose_1.Types.ObjectId(req.user.id), isRead: false }, { isRead: true, readAt: new Date() });
            (0, response_1.sendSuccess)(res, null, 'All notifications marked as read');
        }
        catch (err) {
            (0, response_1.sendError)(res, 'UPDATE_FAILED', err.message, 500);
        }
    }
}
exports.NotificationController = NotificationController;
