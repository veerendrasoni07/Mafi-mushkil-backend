"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ComplaintController = exports.UpdateComplaintSchema = exports.CreateComplaintSchema = void 0;
const zod_1 = require("zod");
const mongoose_1 = require("mongoose");
const complaint_model_1 = require("./complaint.model");
const request_model_1 = require("../requests/request.model");
const catalog_models_1 = require("../catalog/catalog.models");
const user_model_1 = require("../users/user.model");
const notification_model_1 = require("../notifications/notification.model");
const roles_1 = require("../../shared/constants/roles");
const status_1 = require("../../shared/constants/status");
const response_1 = require("../../shared/utils/response");
const query_1 = require("../../shared/utils/query");
exports.CreateComplaintSchema = zod_1.z.object({
    requestId: zod_1.z.string().optional(),
    serviceId: zod_1.z.string().optional(),
    complaintTypeId: zod_1.z.string().optional(),
    serviceTitle: zod_1.z.string().optional(),
    issueCategory: zod_1.z.string().optional(),
    description: zod_1.z.string().min(3, 'Complaint description must be at least 3 characters').max(2000),
});
exports.UpdateComplaintSchema = zod_1.z
    .object({
    status: zod_1.z.nativeEnum(status_1.ComplaintStatus).optional(),
    ownerResponse: zod_1.z.string().min(1).max(2000).optional(),
})
    .refine((data) => data.status !== undefined || data.ownerResponse !== undefined, {
    message: 'At least status or ownerResponse must be provided',
});
class ComplaintController {
    static async create(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const { requestId, serviceId, complaintTypeId, serviceTitle, issueCategory, description } = req.body;
            let requestObjId;
            let serviceObjId;
            let complaintTypeObjId;
            let requestNumber = 'General';
            let serviceSnapshot = serviceTitle || 'General Issue';
            let finalIssueCategory = issueCategory;
            // 1. Guard against sub-services being submitted as complaint types
            if (complaintTypeId) {
                if (!mongoose_1.Types.ObjectId.isValid(complaintTypeId)) {
                    (0, response_1.sendError)(res, 'INVALID_COMPLAINT_TYPE_ID', 'Invalid complaint type ID format', 400);
                    return;
                }
                const categoryAsSubService = await catalog_models_1.CategoryModel.findById(complaintTypeId);
                if (categoryAsSubService) {
                    (0, response_1.sendError)(res, 'INVALID_COMPLAINT_TYPE', 'Sub-services cannot be submitted as complaint types. Please select a valid complaint type.', 400);
                    return;
                }
                const complaintType = await catalog_models_1.ComplaintTypeModel.findById(complaintTypeId);
                if (!complaintType) {
                    (0, response_1.sendError)(res, 'COMPLAINT_TYPE_NOT_FOUND', 'The specified complaint type was not found', 404);
                    return;
                }
                complaintTypeObjId = complaintType._id;
                if (!finalIssueCategory) {
                    finalIssueCategory = complaintType.title;
                }
                if (serviceId) {
                    if (complaintType.serviceId.toString() !== serviceId) {
                        (0, response_1.sendError)(res, 'SERVICE_MISMATCH', 'The selected complaint type does not belong to the selected service', 400);
                        return;
                    }
                }
                else {
                    serviceObjId = complaintType.serviceId;
                    const parentService = await catalog_models_1.ServiceModel.findById(complaintType.serviceId);
                    if (parentService) {
                        serviceSnapshot = parentService.title;
                    }
                }
            }
            // 2. Resolve service if serviceId provided
            if (serviceId) {
                if (!mongoose_1.Types.ObjectId.isValid(serviceId)) {
                    (0, response_1.sendError)(res, 'INVALID_SERVICE_ID', 'Invalid service ID format', 400);
                    return;
                }
                const service = await catalog_models_1.ServiceModel.findById(serviceId);
                if (!service) {
                    (0, response_1.sendError)(res, 'SERVICE_NOT_FOUND', 'The specified service was not found', 404);
                    return;
                }
                serviceObjId = service._id;
                serviceSnapshot = service.title;
            }
            // 3. Resolve request if requestId provided
            if (requestId) {
                if (!mongoose_1.Types.ObjectId.isValid(requestId)) {
                    (0, response_1.sendError)(res, 'INVALID_REQUEST_ID', 'Invalid request ID format', 400);
                    return;
                }
                const request = await request_model_1.ServiceRequestModel.findById(requestId);
                if (!request) {
                    (0, response_1.sendError)(res, 'REQUEST_NOT_FOUND', 'The specified order was not found', 404);
                    return;
                }
                if (request.customerId.toString() !== req.user.id) {
                    (0, response_1.sendError)(res, 'FORBIDDEN', 'You can only raise complaints for your own orders', 403);
                    return;
                }
                requestObjId = request._id;
                requestNumber = request.requestNumber;
                if (!serviceSnapshot || serviceSnapshot === 'General Issue') {
                    serviceSnapshot = request.snapshotTitle;
                }
                if (!serviceObjId) {
                    serviceObjId = request.serviceId;
                }
            }
            const complaint = await complaint_model_1.ComplaintModel.create({
                customerId: new mongoose_1.Types.ObjectId(req.user.id),
                serviceId: serviceObjId,
                complaintTypeId: complaintTypeObjId,
                requestId: requestObjId,
                requestNumberSnapshot: requestNumber,
                serviceTitleSnapshot: serviceSnapshot,
                issueCategory: finalIssueCategory,
                description,
            });
            // Notify Admins/Owners
            try {
                const owners = await user_model_1.UserModel.find({
                    role: { $in: [roles_1.UserRole.ADMIN, roles_1.UserRole.OWNER] },
                    isActive: true,
                });
                for (const owner of owners) {
                    await notification_model_1.NotificationModel.create({
                        recipientUserId: owner._id,
                        title: `Complaint: ${serviceSnapshot}`,
                        body: `${req.user.name} reported an issue: "${description.slice(0, 80)}..."`,
                        type: notification_model_1.NotificationType.COMPLAINT,
                        entityId: complaint._id,
                        entityType: 'Complaint',
                    });
                }
            }
            catch (err) {
                console.warn('[ComplaintController] Failed to notify owner:', err);
            }
            (0, response_1.sendSuccess)(res, complaint, 'Complaint submitted successfully', 201);
        }
        catch (err) {
            (0, response_1.sendError)(res, 'CREATE_COMPLAINT_FAILED', err.message, 500);
        }
    }
    static async enrichComplaints(rawComplaints) {
        if (rawComplaints.length === 0)
            return [];
        const customerIds = new Set();
        const requestIds = new Set();
        for (const c of rawComplaints) {
            if (c.customerId)
                customerIds.add(c.customerId.toString());
            if (c.requestId)
                requestIds.add(c.requestId.toString());
        }
        const [customers, requests] = await Promise.all([
            customerIds.size > 0
                ? user_model_1.UserModel.find({ _id: { $in: Array.from(customerIds) } })
                    .select('name email phone')
                    .lean()
                : Promise.resolve([]),
            requestIds.size > 0
                ? request_model_1.ServiceRequestModel.find({ _id: { $in: Array.from(requestIds) } })
                    .select('requestNumber snapshotTitle status address problemDescription assignedEngineerNameSnapshot createdAt')
                    .lean()
                : Promise.resolve([]),
        ]);
        const customerMap = new Map();
        for (const u of customers) {
            customerMap.set(u._id.toString(), {
                id: u._id.toString(),
                name: u.name,
                email: u.email || null,
                phone: u.phone || null,
            });
        }
        const requestMap = new Map();
        for (const r of requests) {
            requestMap.set(r._id.toString(), {
                id: r._id.toString(),
                requestNumber: r.requestNumber,
                snapshotTitle: r.snapshotTitle,
                status: r.status,
                address: r.address,
                problemDescription: r.problemDescription,
                assignedEngineerName: r.assignedEngineerNameSnapshot || null,
                createdAt: r.createdAt,
            });
        }
        return rawComplaints.map((c) => ({
            ...c,
            customer: c.customerId ? customerMap.get(c.customerId.toString()) || null : null,
            linkedRequest: c.requestId ? requestMap.get(c.requestId.toString()) || null : null,
        }));
    }
    static async getMyComplaints(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const { page, limit, skip } = (0, query_1.parsePagination)(req.query, 20, 100);
            const filter = { customerId: new mongoose_1.Types.ObjectId(req.user.id) };
            const [complaints, total] = await Promise.all([
                complaint_model_1.ComplaintModel.find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limit)
                    .lean(),
                complaint_model_1.ComplaintModel.countDocuments(filter),
            ]);
            const enriched = await ComplaintController.enrichComplaints(complaints);
            (0, response_1.sendSuccess)(res, enriched, undefined, 200, (0, query_1.buildPaginationMeta)(total, page, limit));
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async getAllComplaints(req, res) {
        try {
            const { page, limit, skip } = (0, query_1.parsePagination)(req.query, 20, 100);
            const rawStatus = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
            const filter = {};
            if (rawStatus && Object.values(status_1.ComplaintStatus).includes(rawStatus)) {
                filter.status = rawStatus;
            }
            const [complaints, total] = await Promise.all([
                complaint_model_1.ComplaintModel.find(filter)
                    .sort({ createdAt: -1 })
                    .skip(skip)
                    .limit(limit)
                    .lean(),
                complaint_model_1.ComplaintModel.countDocuments(filter),
            ]);
            const enriched = await ComplaintController.enrichComplaints(complaints);
            (0, response_1.sendSuccess)(res, enriched, undefined, 200, (0, query_1.buildPaginationMeta)(total, page, limit));
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async getComplaintById(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const id = req.params.id;
            if (!mongoose_1.Types.ObjectId.isValid(id)) {
                (0, response_1.sendError)(res, 'INVALID_ID', 'Invalid complaint ID format', 400);
                return;
            }
            const complaint = await complaint_model_1.ComplaintModel.findById(id).lean();
            if (!complaint) {
                (0, response_1.sendError)(res, 'NOT_FOUND', 'Complaint not found', 404);
                return;
            }
            if (!(0, roles_1.isAdminRole)(req.user.role) && complaint.customerId.toString() !== req.user.id) {
                (0, response_1.sendError)(res, 'FORBIDDEN', 'You are not authorized to view this complaint', 403);
                return;
            }
            const [enriched] = await ComplaintController.enrichComplaints([complaint]);
            (0, response_1.sendSuccess)(res, enriched);
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async updateComplaint(req, res) {
        try {
            const id = req.params.id;
            if (!mongoose_1.Types.ObjectId.isValid(id)) {
                (0, response_1.sendError)(res, 'INVALID_ID', 'Invalid complaint ID format', 400);
                return;
            }
            const complaint = await complaint_model_1.ComplaintModel.findById(id);
            if (!complaint) {
                (0, response_1.sendError)(res, 'NOT_FOUND', 'Complaint not found', 404);
                return;
            }
            const { status, ownerResponse } = req.body;
            if (status !== undefined)
                complaint.status = status;
            if (ownerResponse !== undefined)
                complaint.ownerResponse = ownerResponse.trim();
            await complaint.save();
            // Notify customer of complaint review/resolution
            try {
                await notification_model_1.NotificationModel.create({
                    recipientUserId: complaint.customerId,
                    title: `Complaint Update (${complaint.requestNumberSnapshot})`,
                    body: ownerResponse
                        ? ownerResponse.trim()
                        : `Your complaint status has been updated to ${complaint.status}.`,
                    type: notification_model_1.NotificationType.COMPLAINT,
                    entityId: complaint._id,
                    entityType: 'Complaint',
                });
            }
            catch (err) {
                console.warn('[ComplaintController] Failed to notify customer on complaint update:', err);
            }
            (0, response_1.sendSuccess)(res, complaint, 'Complaint updated successfully');
        }
        catch (err) {
            (0, response_1.sendError)(res, 'UPDATE_FAILED', err.message, 500);
        }
    }
}
exports.ComplaintController = ComplaintController;
