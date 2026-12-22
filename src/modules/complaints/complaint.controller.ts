import { Request, Response } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import { ComplaintModel } from './complaint.model';
import { ServiceRequestModel } from '../requests/request.model';
import { ServiceModel, CategoryModel, ComplaintTypeModel } from '../catalog/catalog.models';
import { UserModel } from '../users/user.model';
import { NotificationModel, NotificationType } from '../notifications/notification.model';
import { UserRole, isAdminRole } from '../../shared/constants/roles';
import { ComplaintStatus } from '../../shared/constants/status';
import { sendSuccess, sendError } from '../../shared/utils/response';
import { buildPaginationMeta, parsePagination } from '../../shared/utils/query';

export const CreateComplaintSchema = z.object({
  requestId: z.string().optional(),
  serviceId: z.string().optional(),
  complaintTypeId: z.string().optional(),
  serviceTitle: z.string().optional(),
  issueCategory: z.string().optional(),
  description: z.string().min(3, 'Complaint description must be at least 3 characters').max(2000),
});

export const UpdateComplaintSchema = z
  .object({
    status: z.nativeEnum(ComplaintStatus).optional(),
    ownerResponse: z.string().min(1).max(2000).optional(),
  })
  .refine((data) => data.status !== undefined || data.ownerResponse !== undefined, {
    message: 'At least status or ownerResponse must be provided',
  });

export class ComplaintController {
  static async create(req: Request, res: Response): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, 'UNAUTHORIZED', 'Authentication required', 401);
        return;
      }

      const { requestId, serviceId, complaintTypeId, serviceTitle, issueCategory, description } = req.body;
      let requestObjId: Types.ObjectId | undefined;
      let serviceObjId: Types.ObjectId | undefined;
      let complaintTypeObjId: Types.ObjectId | undefined;
      let requestNumber = 'General';
      let serviceSnapshot = serviceTitle || 'General Issue';
      let finalIssueCategory = issueCategory;

      // 1. Guard against sub-services being submitted as complaint types
      if (complaintTypeId) {
        if (!Types.ObjectId.isValid(complaintTypeId)) {
          sendError(res, 'INVALID_COMPLAINT_TYPE_ID', 'Invalid complaint type ID format', 400);
          return;
        }

        const categoryAsSubService = await CategoryModel.findById(complaintTypeId);
        if (categoryAsSubService) {
          sendError(
            res,
            'INVALID_COMPLAINT_TYPE',
            'Sub-services cannot be submitted as complaint types. Please select a valid complaint type.',
            400
          );
          return;
        }

        const complaintType = await ComplaintTypeModel.findById(complaintTypeId);
        if (!complaintType) {
          sendError(res, 'COMPLAINT_TYPE_NOT_FOUND', 'The specified complaint type was not found', 404);
          return;
        }

        complaintTypeObjId = complaintType._id as Types.ObjectId;
        if (!finalIssueCategory) {
          finalIssueCategory = complaintType.title;
        }

        if (serviceId) {
          if (complaintType.serviceId.toString() !== serviceId) {
            sendError(
              res,
              'SERVICE_MISMATCH',
              'The selected complaint type does not belong to the selected service',
              400
            );
            return;
          }
        } else {
          serviceObjId = complaintType.serviceId as Types.ObjectId;
          const parentService = await ServiceModel.findById(complaintType.serviceId);
          if (parentService) {
            serviceSnapshot = parentService.title;
          }
        }
      }

      // 2. Resolve service if serviceId provided
      if (serviceId) {
        if (!Types.ObjectId.isValid(serviceId)) {
          sendError(res, 'INVALID_SERVICE_ID', 'Invalid service ID format', 400);
          return;
        }
        const service = await ServiceModel.findById(serviceId);
        if (!service) {
          sendError(res, 'SERVICE_NOT_FOUND', 'The specified service was not found', 404);
          return;
        }
        serviceObjId = service._id as Types.ObjectId;
        serviceSnapshot = service.title;
      }

      // 3. Resolve request if requestId provided
      if (requestId) {
        if (!Types.ObjectId.isValid(requestId)) {
          sendError(res, 'INVALID_REQUEST_ID', 'Invalid request ID format', 400);
          return;
        }
        const request = await ServiceRequestModel.findById(requestId);
        if (!request) {
          sendError(res, 'REQUEST_NOT_FOUND', 'The specified order was not found', 404);
          return;
        }
        if (request.customerId.toString() !== req.user.id) {
          sendError(res, 'FORBIDDEN', 'You can only raise complaints for your own orders', 403);
          return;
        }
        requestObjId = request._id as Types.ObjectId;
        requestNumber = request.requestNumber;
        if (!serviceSnapshot || serviceSnapshot === 'General Issue') {
          serviceSnapshot = request.snapshotTitle;
        }
        if (!serviceObjId) {
          serviceObjId = request.serviceId as Types.ObjectId;
        }
      }

      const complaint = await ComplaintModel.create({
        customerId: new Types.ObjectId(req.user.id),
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
        const owners = await UserModel.find({
          role: { $in: [UserRole.ADMIN, UserRole.OWNER] },
          isActive: true,
        });
        for (const owner of owners) {
          await NotificationModel.create({
            recipientUserId: owner._id,
            title: `Complaint: ${serviceSnapshot}`,
            body: `${req.user.name} reported an issue: "${description.slice(0, 80)}..."`,
            type: NotificationType.COMPLAINT,
            entityId: complaint._id,
            entityType: 'Complaint',
          });
        }
      } catch (err) {
        console.warn('[ComplaintController] Failed to notify owner:', err);
      }

      sendSuccess(res, complaint, 'Complaint submitted successfully', 201);
    } catch (err: any) {
      sendError(res, 'CREATE_COMPLAINT_FAILED', err.message, 500);
    }
  }

  private static async enrichComplaints(rawComplaints: any[]): Promise<any[]> {
    if (rawComplaints.length === 0) return [];

    const customerIds = new Set<string>();
    const requestIds = new Set<string>();
    for (const c of rawComplaints) {
      if (c.customerId) customerIds.add(c.customerId.toString());
      if (c.requestId) requestIds.add(c.requestId.toString());
    }

    const [customers, requests] = await Promise.all([
      customerIds.size > 0
        ? UserModel.find({ _id: { $in: Array.from(customerIds) } })
            .select('name email phone')
            .lean()
        : Promise.resolve([]),
      requestIds.size > 0
        ? ServiceRequestModel.find({ _id: { $in: Array.from(requestIds) } })
            .select(
              'requestNumber snapshotTitle status address problemDescription assignedEngineerNameSnapshot createdAt'
            )
            .lean()
        : Promise.resolve([]),
    ]);

    const customerMap = new Map<string, any>();
    for (const u of customers) {
      customerMap.set(u._id.toString(), {
        id: u._id.toString(),
        name: u.name,
        email: u.email || null,
        phone: u.phone || null,
      });
    }

    const requestMap = new Map<string, any>();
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

  static async getMyComplaints(req: Request, res: Response): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, 'UNAUTHORIZED', 'Authentication required', 401);
        return;
      }

      const { page, limit, skip } = parsePagination(req.query, 20, 100);
      const filter = { customerId: new Types.ObjectId(req.user.id) };

      const [complaints, total] = await Promise.all([
        ComplaintModel.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        ComplaintModel.countDocuments(filter),
      ]);

      const enriched = await ComplaintController.enrichComplaints(complaints);
      sendSuccess(res, enriched, undefined, 200, buildPaginationMeta(total, page, limit));
    } catch (err: any) {
      sendError(res, 'FETCH_FAILED', err.message, 500);
    }
  }

  static async getAllComplaints(req: Request, res: Response): Promise<void> {
    try {
      const { page, limit, skip } = parsePagination(req.query, 20, 100);
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : undefined;
      const filter: Record<string, any> = {};
      if (rawStatus && Object.values(ComplaintStatus).includes(rawStatus as ComplaintStatus)) {
        filter.status = rawStatus;
      }

      const [complaints, total] = await Promise.all([
        ComplaintModel.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        ComplaintModel.countDocuments(filter),
      ]);

      const enriched = await ComplaintController.enrichComplaints(complaints);
      sendSuccess(res, enriched, undefined, 200, buildPaginationMeta(total, page, limit));
    } catch (err: any) {
      sendError(res, 'FETCH_FAILED', err.message, 500);
    }
  }

  static async getComplaintById(req: Request, res: Response): Promise<void> {
    try {
      if (!req.user) {
        sendError(res, 'UNAUTHORIZED', 'Authentication required', 401);
        return;
      }

      const id = req.params.id as string;
      if (!Types.ObjectId.isValid(id)) {
        sendError(res, 'INVALID_ID', 'Invalid complaint ID format', 400);
        return;
      }

      const complaint = await ComplaintModel.findById(id).lean();
      if (!complaint) {
        sendError(res, 'NOT_FOUND', 'Complaint not found', 404);
        return;
      }

      if (!isAdminRole(req.user.role) && complaint.customerId.toString() !== req.user.id) {
        sendError(res, 'FORBIDDEN', 'You are not authorized to view this complaint', 403);
        return;
      }

      const [enriched] = await ComplaintController.enrichComplaints([complaint]);
      sendSuccess(res, enriched);
    } catch (err: any) {
      sendError(res, 'FETCH_FAILED', err.message, 500);
    }
  }

  static async updateComplaint(req: Request, res: Response): Promise<void> {
    try {
      const id = req.params.id as string;
      if (!Types.ObjectId.isValid(id)) {
        sendError(res, 'INVALID_ID', 'Invalid complaint ID format', 400);
        return;
      }

      const complaint = await ComplaintModel.findById(id);
      if (!complaint) {
        sendError(res, 'NOT_FOUND', 'Complaint not found', 404);
        return;
      }

      const { status, ownerResponse } = req.body;
      if (status !== undefined) complaint.status = status;
      if (ownerResponse !== undefined) complaint.ownerResponse = ownerResponse.trim();

      await complaint.save();

      // Notify customer of complaint review/resolution
      try {
        await NotificationModel.create({
          recipientUserId: complaint.customerId,
          title: `Complaint Update (${complaint.requestNumberSnapshot})`,
          body: ownerResponse
            ? ownerResponse.trim()
            : `Your complaint status has been updated to ${complaint.status}.`,
          type: NotificationType.COMPLAINT,
          entityId: complaint._id,
          entityType: 'Complaint',
        });
      } catch (err) {
        console.warn('[ComplaintController] Failed to notify customer on complaint update:', err);
      }

      sendSuccess(res, complaint, 'Complaint updated successfully');
    } catch (err: any) {
      sendError(res, 'UPDATE_FAILED', err.message, 500);
    }
  }
}
