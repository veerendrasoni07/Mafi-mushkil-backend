"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RequestController = exports.AssignEngineerSchema = exports.CreateRequestSchema = void 0;
const zod_1 = require("zod");
const request_service_1 = require("./request.service");
const status_1 = require("../../shared/constants/status");
const response_1 = require("../../shared/utils/response");
const query_1 = require("../../shared/utils/query");
exports.CreateRequestSchema = zod_1.z.object({
    serviceId: zod_1.z.string().min(1, 'Service ID is required'),
    categoryId: zod_1.z.string().optional(),
    subServiceId: zod_1.z.string().optional(),
    productId: zod_1.z.string().optional(),
    problemDescription: zod_1.z.string().min(3, 'Problem description must be at least 3 characters').max(2000),
    address: zod_1.z.string().min(5, 'Address must be at least 5 characters').max(500),
});
exports.AssignEngineerSchema = zod_1.z.object({
    engineerId: zod_1.z.string().min(1, 'Engineer ID is required'),
});
class RequestController {
    static async create(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const idempotencyKey = req.headers['idempotency-key'] || undefined;
            const targetCategoryId = req.body.categoryId || req.body.subServiceId;
            const request = await request_service_1.RequestService.createRequest({
                customerId: req.user.id,
                serviceId: req.body.serviceId,
                categoryId: targetCategoryId,
                productId: req.body.productId,
                problemDescription: req.body.problemDescription,
                address: req.body.address,
                idempotencyKey,
            });
            (0, response_1.sendSuccess)(res, request, 'Request raised successfully', 201);
        }
        catch (err) {
            switch (err.message) {
                case 'INVALID_SERVICE_ID':
                case 'INVALID_CATEGORY_ID':
                case 'INVALID_PRODUCT_ID':
                    (0, response_1.sendError)(res, 'INVALID_ID', 'Invalid catalog identifier format', 400);
                    return;
                case 'SERVICE_NOT_FOUND':
                    (0, response_1.sendError)(res, 'SERVICE_NOT_FOUND', 'The requested service is unavailable or not found', 404);
                    return;
                case 'COMPLAINT_TYPE_NOT_ALLOWED_AS_SUB_SERVICE':
                    (0, response_1.sendError)(res, 'INVALID_SUB_SERVICE', 'Complaint types cannot be booked as regular sub-services. Please use the complaint registration workflow.', 400);
                    return;
                case 'CATEGORY_NOT_FOUND':
                    (0, response_1.sendError)(res, 'CATEGORY_NOT_FOUND', 'The specified sub-service is unavailable or not found', 404);
                    return;
                case 'CATEGORY_SERVICE_MISMATCH':
                case 'PRODUCT_SERVICE_MISMATCH':
                case 'PRODUCT_CATEGORY_MISMATCH':
                    (0, response_1.sendError)(res, 'SERVICE_MISMATCH', 'Selected option does not belong to the chosen service/category', 400);
                    return;
                case 'PRODUCT_UNAVAILABLE':
                    (0, response_1.sendError)(res, 'PRODUCT_UNAVAILABLE', 'The selected product is no longer available.', 409);
                    return;
                default:
                    (0, response_1.sendError)(res, 'CREATE_REQUEST_FAILED', err.message, 500);
            }
        }
    }
    static async getMyRequests(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const pagination = (0, query_1.parsePagination)(req.query, 20, 100);
            const rawStatus = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
            const status = rawStatus && Object.values(status_1.RequestStatus).includes(rawStatus)
                ? rawStatus
                : undefined;
            const { items, total } = await request_service_1.RequestService.getCustomerRequests(req.user.id, pagination, status);
            (0, response_1.sendSuccess)(res, items, undefined, 200, (0, query_1.buildPaginationMeta)(total, pagination.page, pagination.limit));
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async getDashboardSummary(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const summary = await request_service_1.RequestService.getCustomerDashboardSummary(req.user.id);
            (0, response_1.sendSuccess)(res, summary);
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async getAll(req, res) {
        try {
            const pagination = (0, query_1.parsePagination)(req.query, 20, 100);
            const rawStatus = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
            const status = rawStatus && Object.values(status_1.RequestStatus).includes(rawStatus)
                ? rawStatus
                : undefined;
            const search = typeof req.query.search === 'string' ? req.query.search : undefined;
            const { items, total } = await request_service_1.RequestService.getAllRequests(pagination, status, search);
            (0, response_1.sendSuccess)(res, items, undefined, 200, (0, query_1.buildPaginationMeta)(total, pagination.page, pagination.limit));
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async getOwnerSummary(_req, res) {
        try {
            const summary = await request_service_1.RequestService.getOwnerSummary();
            (0, response_1.sendSuccess)(res, summary);
        }
        catch (err) {
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async getById(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const id = req.params.id;
            const request = await request_service_1.RequestService.getRequestById(id, req.user.id, req.user.role);
            (0, response_1.sendSuccess)(res, request);
        }
        catch (err) {
            if (err.message === 'INVALID_REQUEST_ID') {
                (0, response_1.sendError)(res, 'INVALID_ID', 'Invalid request ID format', 400);
                return;
            }
            if (err.message === 'REQUEST_NOT_FOUND') {
                (0, response_1.sendError)(res, 'REQUEST_NOT_FOUND', 'Service request not found', 404);
                return;
            }
            if (err.message === 'FORBIDDEN_REQUEST_ACCESS') {
                (0, response_1.sendError)(res, 'FORBIDDEN', 'You are not authorized to view this service request', 403);
                return;
            }
            (0, response_1.sendError)(res, 'FETCH_FAILED', err.message, 500);
        }
    }
    static async assignEngineer(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const id = req.params.id;
            const { engineerId } = req.body;
            const updated = await request_service_1.RequestService.assignEngineer(id, engineerId, req.user.id);
            (0, response_1.sendSuccess)(res, updated, 'Engineer assigned successfully');
        }
        catch (err) {
            if (err.message === 'INVALID_REQUEST_ID' || err.message === 'INVALID_ENGINEER_ID') {
                (0, response_1.sendError)(res, 'INVALID_ID', 'Invalid identifier format', 400);
                return;
            }
            if (err.message === 'REQUEST_NOT_FOUND') {
                (0, response_1.sendError)(res, 'REQUEST_NOT_FOUND', 'Service request not found', 404);
                return;
            }
            if (err.message === 'ENGINEER_NOT_FOUND_OR_INACTIVE') {
                (0, response_1.sendError)(res, 'INVALID_ENGINEER', 'Engineer not found or is inactive', 404);
                return;
            }
            if (err.message === 'CANNOT_ASSIGN_RESOLVED_REQUEST') {
                (0, response_1.sendError)(res, 'CONFLICT', 'Cannot assign an engineer to an already resolved request', 409);
                return;
            }
            (0, response_1.sendError)(res, 'ASSIGN_FAILED', err.message, 500);
        }
    }
    static async resolve(req, res) {
        try {
            if (!req.user) {
                (0, response_1.sendError)(res, 'UNAUTHORIZED', 'Authentication required', 401);
                return;
            }
            const id = req.params.id;
            const updated = await request_service_1.RequestService.resolveRequest(id, req.user.id);
            (0, response_1.sendSuccess)(res, updated, 'Task marked as resolved');
        }
        catch (err) {
            if (err.message === 'INVALID_REQUEST_ID') {
                (0, response_1.sendError)(res, 'INVALID_ID', 'Invalid request ID format', 400);
                return;
            }
            if (err.message === 'REQUEST_NOT_FOUND') {
                (0, response_1.sendError)(res, 'REQUEST_NOT_FOUND', 'Service request not found', 404);
                return;
            }
            if (err.message === 'UNAUTHORIZED_ENGINEER') {
                (0, response_1.sendError)(res, 'FORBIDDEN', 'You are not assigned to resolve this task', 403);
                return;
            }
            if (err.message === 'INVALID_STATUS_TRANSITION') {
                (0, response_1.sendError)(res, 'BAD_REQUEST', 'Only ASSIGNED tasks can be marked resolved', 400);
                return;
            }
            (0, response_1.sendError)(res, 'RESOLVE_FAILED', err.message, 500);
        }
    }
}
exports.RequestController = RequestController;
