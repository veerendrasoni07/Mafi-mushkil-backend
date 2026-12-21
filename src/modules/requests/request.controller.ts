import { Request, Response } from 'express';
import { z } from 'zod';
import { RequestService } from './request.service';
import { RequestStatus } from '../../shared/constants/status';
import { sendSuccess, sendError } from '../../shared/utils/response';
import { buildPaginationMeta, parsePagination } from '../../shared/utils/query';

export const CreateRequestSchema = z.object({
  serviceId: z.string().min(1, 'Service ID is required'),
  categoryId: z.string().optional(),
  subServiceId: z.string().optional(),
  productId: z.string().optional(),
  problemDescription: z.string().min(3, 'Problem description must be at least 3 characters').max(2000),
  address: z.string().min(5, 'Address must be at least 5 characters').max(500),
});

export const AssignEngineerSchema = z.object({
  engineerId: z.string().min(1, 'Engineer ID is required'),
});

export class RequestController {
  static async create(req: Request, res: Response): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, 'UNAUTHORIZED', 'Authentication required', 401);
        return;
      }

      const idempotencyKey = (req.headers['idempotency-key'] as string) || undefined;
      const targetCategoryId = req.body.categoryId || req.body.subServiceId;

      const request = await RequestService.createRequest({
        customerId: req.user.id,
        serviceId: req.body.serviceId,
        categoryId: targetCategoryId,
        productId: req.body.productId,
        problemDescription: req.body.problemDescription,
        address: req.body.address,
        idempotencyKey,
      });

      sendSuccess(res, request, 'Request raised successfully', 201);
    } catch (err: any) {
      switch (err.message) {
        case 'INVALID_SERVICE_ID':
        case 'INVALID_CATEGORY_ID':
        case 'INVALID_PRODUCT_ID':
          sendError(res, 'INVALID_ID', 'Invalid catalog identifier format', 400);
          return;
        case 'SERVICE_NOT_FOUND':
          sendError(res, 'SERVICE_NOT_FOUND', 'The requested service is unavailable or not found', 404);
          return;
        case 'COMPLAINT_TYPE_NOT_ALLOWED_AS_SUB_SERVICE':
          sendError(
            res,
            'INVALID_SUB_SERVICE',
            'Complaint types cannot be booked as regular sub-services. Please use the complaint registration workflow.',
            400
          );
          return;
        case 'CATEGORY_NOT_FOUND':
          sendError(res, 'CATEGORY_NOT_FOUND', 'The specified sub-service is unavailable or not found', 404);
          return;
        case 'CATEGORY_SERVICE_MISMATCH':
        case 'PRODUCT_SERVICE_MISMATCH':
        case 'PRODUCT_CATEGORY_MISMATCH':
          sendError(res, 'SERVICE_MISMATCH', 'Selected option does not belong to the chosen service/category', 400);
          return;
        case 'PRODUCT_UNAVAILABLE':
          sendError(res, 'PRODUCT_UNAVAILABLE', 'The selected product is no longer available.', 409);
          return;
        default:
          sendError(res, 'CREATE_REQUEST_FAILED', err.message, 500);
      }
    }
  }

  static async getMyRequests(req: Request, res: Response): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, 'UNAUTHORIZED', 'Authentication required', 401);
        return;
      }
      const pagination = parsePagination(req.query, 20, 100);
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
      const status =
        rawStatus && Object.values(RequestStatus).includes(rawStatus as RequestStatus)
          ? (rawStatus as RequestStatus)
          : undefined;

      const { items, total } = await RequestService.getCustomerRequests(req.user.id, pagination, status);
      sendSuccess(res, items, undefined, 200, buildPaginationMeta(total, pagination.page, pagination.limit));
    } catch (err: any) {
      sendError(res, 'FETCH_FAILED', err.message, 500);
    }
  }

  static async getDashboardSummary(req: Request, res: Response): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, 'UNAUTHORIZED', 'Authentication required', 401);
        return;
      }
      const summary = await RequestService.getCustomerDashboardSummary(req.user.id);
      sendSuccess(res, summary);
    } catch (err: any) {
      sendError(res, 'FETCH_FAILED', err.message, 500);
    }
  }

  static async getAll(req: Request, res: Response): Promise<void> {
    try {
      const pagination = parsePagination(req.query, 20, 100);
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
      const status =
        rawStatus && Object.values(RequestStatus).includes(rawStatus as RequestStatus)
          ? (rawStatus as RequestStatus)
          : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;

      const { items, total } = await RequestService.getAllRequests(pagination, status, search);
      sendSuccess(res, items, undefined, 200, buildPaginationMeta(total, pagination.page, pagination.limit));
    } catch (err: any) {
      sendError(res, 'FETCH_FAILED', err.message, 500);
    }
  }

  static async getOwnerSummary(_req: Request, res: Response): Promise<void> {
    try {
      const summary = await RequestService.getOwnerSummary();
      sendSuccess(res, summary);
    } catch (err: any) {
      sendError(res, 'FETCH_FAILED', err.message, 500);
    }
  }

  static async getById(req: Request, res: Response): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, 'UNAUTHORIZED', 'Authentication required', 401);
        return;
      }
      const id = req.params.id as string;
      const request = await RequestService.getRequestById(id, req.user.id, req.user.role);
      sendSuccess(res, request);
    } catch (err: any) {
      if (err.message === 'INVALID_REQUEST_ID') {
        sendError(res, 'INVALID_ID', 'Invalid request ID format', 400);
        return;
      }
      if (err.message === 'REQUEST_NOT_FOUND') {
        sendError(res, 'REQUEST_NOT_FOUND', 'Service request not found', 404);
        return;
      }
      if (err.message === 'FORBIDDEN_REQUEST_ACCESS') {
        sendError(res, 'FORBIDDEN', 'You are not authorized to view this service request', 403);
        return;
      }
      sendError(res, 'FETCH_FAILED', err.message, 500);
    }
  }

  static async assignEngineer(req: Request, res: Response): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, 'UNAUTHORIZED', 'Authentication required', 401);
        return;
      }
      const id = req.params.id as string;
      const { engineerId } = req.body;

      const updated = await RequestService.assignEngineer(id, engineerId, req.user.id);
      sendSuccess(res, updated, 'Engineer assigned successfully');
    } catch (err: any) {
      if (err.message === 'INVALID_REQUEST_ID' || err.message === 'INVALID_ENGINEER_ID') {
        sendError(res, 'INVALID_ID', 'Invalid identifier format', 400);
        return;
      }
      if (err.message === 'REQUEST_NOT_FOUND') {
        sendError(res, 'REQUEST_NOT_FOUND', 'Service request not found', 404);
        return;
      }
      if (err.message === 'ENGINEER_NOT_FOUND_OR_INACTIVE') {
        sendError(res, 'INVALID_ENGINEER', 'Engineer not found or is inactive', 404);
        return;
      }
      if (err.message === 'CANNOT_ASSIGN_RESOLVED_REQUEST') {
        sendError(res, 'CONFLICT', 'Cannot assign an engineer to an already resolved request', 409);
        return;
      }
      sendError(res, 'ASSIGN_FAILED', err.message, 500);
    }
  }

  static async resolve(req: Request, res: Response): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, 'UNAUTHORIZED', 'Authentication required', 401);
        return;
      }
      const id = req.params.id as string;
      const updated = await RequestService.resolveRequest(id, req.user.id);
      sendSuccess(res, updated, 'Task marked as resolved');
    } catch (err: any) {
      if (err.message === 'INVALID_REQUEST_ID') {
        sendError(res, 'INVALID_ID', 'Invalid request ID format', 400);
        return;
      }
      if (err.message === 'REQUEST_NOT_FOUND') {
        sendError(res, 'REQUEST_NOT_FOUND', 'Service request not found', 404);
        return;
      }
      if (err.message === 'UNAUTHORIZED_ENGINEER') {
        sendError(res, 'FORBIDDEN', 'You are not assigned to resolve this task', 403);
        return;
      }
      if (err.message === 'INVALID_STATUS_TRANSITION') {
        sendError(res, 'BAD_REQUEST', 'Only ASSIGNED tasks can be marked resolved', 400);
        return;
      }
      sendError(res, 'RESOLVE_FAILED', err.message, 500);
    }
  }
}
