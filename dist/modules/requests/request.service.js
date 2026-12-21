"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RequestService = void 0;
const mongoose_1 = require("mongoose");
const request_model_1 = require("./request.model");
const catalog_models_1 = require("../catalog/catalog.models");
const user_model_1 = require("../users/user.model");
const notification_model_1 = require("../notifications/notification.model");
const status_1 = require("../../shared/constants/status");
const roles_1 = require("../../shared/constants/roles");
const request_number_1 = require("../../shared/utils/request-number");
const query_1 = require("../../shared/utils/query");
class RequestService {
    static async createRequest(input) {
        if (input.idempotencyKey) {
            const existing = await request_model_1.ServiceRequestModel.findOne({
                customerId: new mongoose_1.Types.ObjectId(input.customerId),
                idempotencyKey: input.idempotencyKey,
            });
            if (existing) {
                return existing;
            }
        }
        if (!mongoose_1.Types.ObjectId.isValid(input.serviceId)) {
            throw new Error('INVALID_SERVICE_ID');
        }
        const customer = await user_model_1.UserModel.findById(input.customerId);
        if (!customer) {
            throw new Error('CUSTOMER_NOT_FOUND');
        }
        const service = await catalog_models_1.ServiceModel.findById(input.serviceId);
        if (!service || !service.isActive) {
            throw new Error('SERVICE_NOT_FOUND');
        }
        let snapshotTitle = service.title;
        let snapshotPriceMinorUnits;
        if (input.categoryId) {
            if (!mongoose_1.Types.ObjectId.isValid(input.categoryId)) {
                throw new Error('INVALID_CATEGORY_ID');
            }
            // Ensure complaint types cannot accidentally be submitted as normal booking sub-services
            const complaintType = await catalog_models_1.ComplaintTypeModel.findById(input.categoryId);
            if (complaintType) {
                throw new Error('COMPLAINT_TYPE_NOT_ALLOWED_AS_SUB_SERVICE');
            }
            const category = await catalog_models_1.CategoryModel.findById(input.categoryId);
            if (!category || !category.isActive) {
                throw new Error('CATEGORY_NOT_FOUND');
            }
            if (category.serviceId.toString() !== service._id.toString()) {
                throw new Error('CATEGORY_SERVICE_MISMATCH');
            }
            snapshotTitle = `${service.title} - ${category.title}`;
        }
        if (input.productId) {
            if (!mongoose_1.Types.ObjectId.isValid(input.productId)) {
                throw new Error('INVALID_PRODUCT_ID');
            }
            const product = await catalog_models_1.ProductModel.findById(input.productId);
            if (!product || !product.isActive) {
                throw new Error('PRODUCT_UNAVAILABLE');
            }
            if (product.serviceId.toString() !== service._id.toString()) {
                throw new Error('PRODUCT_SERVICE_MISMATCH');
            }
            if (input.categoryId && product.categoryId.toString() !== input.categoryId) {
                throw new Error('PRODUCT_CATEGORY_MISMATCH');
            }
            snapshotTitle = `${service.title} - ${product.title}`;
            snapshotPriceMinorUnits = product.priceMinorUnits;
        }
        const requestNumber = await (0, request_number_1.generateNextRequestNumber)();
        let request;
        try {
            request = await request_model_1.ServiceRequestModel.create({
                requestNumber,
                customerId: customer._id,
                customerNameSnapshot: customer.name,
                customerPhoneSnapshot: customer.phone || '',
                serviceId: service._id,
                categoryId: input.categoryId ? new mongoose_1.Types.ObjectId(input.categoryId) : undefined,
                productId: input.productId ? new mongoose_1.Types.ObjectId(input.productId) : undefined,
                snapshotTitle,
                snapshotPriceMinorUnits,
                problemDescription: input.problemDescription,
                address: input.address,
                status: status_1.RequestStatus.OPEN,
                idempotencyKey: input.idempotencyKey,
                statusHistory: [
                    {
                        status: status_1.RequestStatus.OPEN,
                        changedBy: customer._id,
                        changedAt: new Date(),
                        note: 'Request created by customer',
                    },
                ],
            });
        }
        catch (err) {
            if (err?.code === 11000 && input.idempotencyKey) {
                const existing = await request_model_1.ServiceRequestModel.findOne({
                    customerId: customer._id,
                    idempotencyKey: input.idempotencyKey,
                });
                if (existing) {
                    return existing;
                }
            }
            throw err;
        }
        // Notify all admins/owners
        try {
            const owners = await user_model_1.UserModel.find({
                role: { $in: [roles_1.UserRole.ADMIN, roles_1.UserRole.OWNER] },
                isActive: true,
            });
            for (const owner of owners) {
                await notification_model_1.NotificationModel.create({
                    recipientUserId: owner._id,
                    title: `New Request ${request.requestNumber}`,
                    body: `${customer.name} raised a new request for ${snapshotTitle} at ${input.address}.`,
                    type: notification_model_1.NotificationType.SYSTEM,
                    entityId: request._id,
                    entityType: 'ServiceRequest',
                });
            }
        }
        catch (err) {
            console.warn('[RequestService] Notification delivery to owner failed:', err);
        }
        return request;
    }
    static async getRequestById(requestId, userId, role) {
        if (!mongoose_1.Types.ObjectId.isValid(requestId)) {
            throw new Error('INVALID_REQUEST_ID');
        }
        const request = await request_model_1.ServiceRequestModel.findById(requestId).lean();
        if (!request) {
            throw new Error('REQUEST_NOT_FOUND');
        }
        if ((0, roles_1.isAdminRole)(role)) {
            return request;
        }
        if (role === roles_1.UserRole.CUSTOMER && request.customerId.toString() === userId) {
            return request;
        }
        if (role === roles_1.UserRole.ENGINEER &&
            request.assignedEngineerId &&
            request.assignedEngineerId.toString() === userId) {
            return request;
        }
        throw new Error('FORBIDDEN_REQUEST_ACCESS');
    }
    static async getCustomerRequests(customerId, pagination, status) {
        const filter = { customerId: new mongoose_1.Types.ObjectId(customerId) };
        if (status) {
            filter.status = status;
        }
        const [items, total] = await Promise.all([
            request_model_1.ServiceRequestModel.find(filter)
                .sort({ createdAt: -1 })
                .skip(pagination.skip)
                .limit(pagination.limit)
                .lean(),
            request_model_1.ServiceRequestModel.countDocuments(filter),
        ]);
        return { items, total };
    }
    static async getCustomerDashboardSummary(customerId) {
        const custId = new mongoose_1.Types.ObjectId(customerId);
        const [totalOrders, activeOrders, doneOrders, recentOrders] = await Promise.all([
            request_model_1.ServiceRequestModel.countDocuments({ customerId: custId }),
            request_model_1.ServiceRequestModel.countDocuments({
                customerId: custId,
                status: { $in: [status_1.RequestStatus.OPEN, status_1.RequestStatus.ASSIGNED] },
            }),
            request_model_1.ServiceRequestModel.countDocuments({ customerId: custId, status: status_1.RequestStatus.RESOLVED }),
            request_model_1.ServiceRequestModel.find({ customerId: custId }).sort({ createdAt: -1 }).limit(5).lean(),
        ]);
        return {
            totalOrders,
            activeOrders,
            doneOrders,
            recentOrders,
        };
    }
    static async getAllRequests(pagination, status, search) {
        const filter = {};
        if (status) {
            filter.status = status;
        }
        if (search && search.trim()) {
            const safeRegex = new RegExp((0, query_1.escapeRegex)(search.trim()), 'i');
            filter.$or = [
                { requestNumber: safeRegex },
                { customerNameSnapshot: safeRegex },
                { snapshotTitle: safeRegex },
                { address: safeRegex },
            ];
        }
        const [items, total] = await Promise.all([
            request_model_1.ServiceRequestModel.find(filter)
                .sort({ createdAt: -1 })
                .skip(pagination.skip)
                .limit(pagination.limit)
                .lean(),
            request_model_1.ServiceRequestModel.countDocuments(filter),
        ]);
        return { items, total };
    }
    static async getOwnerSummary() {
        const [newCount, activeCount, doneCount] = await Promise.all([
            request_model_1.ServiceRequestModel.countDocuments({ status: status_1.RequestStatus.OPEN }),
            request_model_1.ServiceRequestModel.countDocuments({ status: status_1.RequestStatus.ASSIGNED }),
            request_model_1.ServiceRequestModel.countDocuments({ status: status_1.RequestStatus.RESOLVED }),
        ]);
        return {
            newCount,
            activeCount,
            doneCount,
        };
    }
    static async assignEngineer(requestId, engineerId, ownerId) {
        if (!mongoose_1.Types.ObjectId.isValid(requestId)) {
            throw new Error('INVALID_REQUEST_ID');
        }
        if (!mongoose_1.Types.ObjectId.isValid(engineerId)) {
            throw new Error('INVALID_ENGINEER_ID');
        }
        const engineer = await user_model_1.UserModel.findOne({ _id: engineerId, role: roles_1.UserRole.ENGINEER, isActive: true });
        if (!engineer) {
            throw new Error('ENGINEER_NOT_FOUND_OR_INACTIVE');
        }
        const existing = await request_model_1.ServiceRequestModel.findById(requestId);
        if (!existing) {
            throw new Error('REQUEST_NOT_FOUND');
        }
        if (existing.status === status_1.RequestStatus.RESOLVED) {
            throw new Error('CANNOT_ASSIGN_RESOLVED_REQUEST');
        }
        const previousEngineerName = existing.assignedEngineerNameSnapshot;
        const now = new Date();
        const updated = await request_model_1.ServiceRequestModel.findOneAndUpdate({ _id: existing._id, status: { $ne: status_1.RequestStatus.RESOLVED } }, {
            $set: {
                assignedEngineerId: engineer._id,
                assignedEngineerNameSnapshot: engineer.name,
                assignedAt: now,
                status: status_1.RequestStatus.ASSIGNED,
            },
            $push: {
                statusHistory: {
                    status: status_1.RequestStatus.ASSIGNED,
                    changedBy: new mongoose_1.Types.ObjectId(ownerId),
                    changedAt: now,
                    note: previousEngineerName
                        ? `Reassigned from ${previousEngineerName} to ${engineer.name}`
                        : `Assigned to ${engineer.name}`,
                },
            },
        }, { new: true });
        if (!updated) {
            throw new Error('CANNOT_ASSIGN_RESOLVED_REQUEST');
        }
        // Notify Customer & Assigned Engineer
        try {
            await notification_model_1.NotificationModel.create({
                recipientUserId: updated.customerId,
                title: 'Engineer Assigned',
                body: `${engineer.name} is assigned to your ${updated.snapshotTitle} request.`,
                type: notification_model_1.NotificationType.ASSIGNMENT,
                entityId: updated._id,
                entityType: 'ServiceRequest',
            });
            await notification_model_1.NotificationModel.create({
                recipientUserId: engineer._id,
                title: 'New Task Assigned',
                body: `You have been assigned to request ${updated.requestNumber}: ${updated.snapshotTitle}.`,
                type: notification_model_1.NotificationType.ASSIGNMENT,
                entityId: updated._id,
                entityType: 'ServiceRequest',
            });
        }
        catch (err) {
            console.warn('[RequestService] Notification delivery on assignment failed:', err);
        }
        return updated;
    }
    static async resolveRequest(requestId, engineerId) {
        if (!mongoose_1.Types.ObjectId.isValid(requestId)) {
            throw new Error('INVALID_REQUEST_ID');
        }
        const request = await request_model_1.ServiceRequestModel.findById(requestId);
        if (!request) {
            throw new Error('REQUEST_NOT_FOUND');
        }
        if (!request.assignedEngineerId || request.assignedEngineerId.toString() !== engineerId) {
            throw new Error('UNAUTHORIZED_ENGINEER');
        }
        if (request.status === status_1.RequestStatus.RESOLVED) {
            return request; // Idempotent resolution
        }
        if (request.status !== status_1.RequestStatus.ASSIGNED) {
            throw new Error('INVALID_STATUS_TRANSITION');
        }
        const now = new Date();
        const updated = await request_model_1.ServiceRequestModel.findOneAndUpdate({
            _id: request._id,
            assignedEngineerId: new mongoose_1.Types.ObjectId(engineerId),
            status: status_1.RequestStatus.ASSIGNED,
        }, {
            $set: {
                status: status_1.RequestStatus.RESOLVED,
                resolvedAt: now,
            },
            $push: {
                statusHistory: {
                    status: status_1.RequestStatus.RESOLVED,
                    changedBy: new mongoose_1.Types.ObjectId(engineerId),
                    changedAt: now,
                    note: 'Marked resolved by assigned engineer',
                },
            },
        }, { new: true });
        if (!updated) {
            const latest = await request_model_1.ServiceRequestModel.findById(requestId);
            if (latest && latest.status === status_1.RequestStatus.RESOLVED) {
                return latest;
            }
            throw new Error('INVALID_STATUS_TRANSITION');
        }
        // Notify Customer
        try {
            await notification_model_1.NotificationModel.create({
                recipientUserId: updated.customerId,
                title: 'Request Resolved',
                body: `Your ${updated.snapshotTitle} request ${updated.requestNumber} is resolved. Please rate us!`,
                type: notification_model_1.NotificationType.RESOLUTION,
                entityId: updated._id,
                entityType: 'ServiceRequest',
            });
        }
        catch (err) {
            console.warn('[RequestService] Notification delivery on resolution failed:', err);
        }
        return updated;
    }
}
exports.RequestService = RequestService;
