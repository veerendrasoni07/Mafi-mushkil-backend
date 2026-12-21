import { Types } from 'mongoose';
import { ServiceRequestModel, IServiceRequest } from './request.model';
import { ServiceModel, CategoryModel, ProductModel, ComplaintTypeModel } from '../catalog/catalog.models';
import { UserModel } from '../users/user.model';
import { NotificationModel, NotificationType } from '../notifications/notification.model';
import { RequestStatus } from '../../shared/constants/status';
import { UserRole, isAdminRole } from '../../shared/constants/roles';
import { generateNextRequestNumber } from '../../shared/utils/request-number';
import { escapeRegex, PaginationParams } from '../../shared/utils/query';

export interface CreateRequestInput {
  customerId: string;
  serviceId: string;
  categoryId?: string;
  productId?: string;
  problemDescription: string;
  address: string;
  idempotencyKey?: string;
}

export class RequestService {
  static async createRequest(input: CreateRequestInput): Promise<IServiceRequest> {
    if (input.idempotencyKey) {
      const existing = await ServiceRequestModel.findOne({
        customerId: new Types.ObjectId(input.customerId),
        idempotencyKey: input.idempotencyKey,
      });
      if (existing) {
        return existing;
      }
    }

    if (!Types.ObjectId.isValid(input.serviceId)) {
      throw new Error('INVALID_SERVICE_ID');
    }

    const customer = await UserModel.findById(input.customerId);
    if (!customer) {
      throw new Error('CUSTOMER_NOT_FOUND');
    }

    const service = await ServiceModel.findById(input.serviceId);
    if (!service || !service.isActive) {
      throw new Error('SERVICE_NOT_FOUND');
    }

    let snapshotTitle = service.title;
    let snapshotPriceMinorUnits: number | undefined;

    if (input.categoryId) {
      if (!Types.ObjectId.isValid(input.categoryId)) {
        throw new Error('INVALID_CATEGORY_ID');
      }

      // Ensure complaint types cannot accidentally be submitted as normal booking sub-services
      const complaintType = await ComplaintTypeModel.findById(input.categoryId);
      if (complaintType) {
        throw new Error('COMPLAINT_TYPE_NOT_ALLOWED_AS_SUB_SERVICE');
      }

      const category = await CategoryModel.findById(input.categoryId);
      if (!category || !category.isActive) {
        throw new Error('CATEGORY_NOT_FOUND');
      }

      if (category.serviceId.toString() !== service._id.toString()) {
        throw new Error('CATEGORY_SERVICE_MISMATCH');
      }

      snapshotTitle = `${service.title} - ${category.title}`;
    }

    if (input.productId) {
      if (!Types.ObjectId.isValid(input.productId)) {
        throw new Error('INVALID_PRODUCT_ID');
      }
      const product = await ProductModel.findById(input.productId);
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

    const requestNumber = await generateNextRequestNumber();

    let request: IServiceRequest;
    try {
      request = await ServiceRequestModel.create({
        requestNumber,
        customerId: customer._id,
        customerNameSnapshot: customer.name,
        customerPhoneSnapshot: customer.phone || '',
        serviceId: service._id,
        categoryId: input.categoryId ? new Types.ObjectId(input.categoryId) : undefined,
        productId: input.productId ? new Types.ObjectId(input.productId) : undefined,
        snapshotTitle,
        snapshotPriceMinorUnits,
        problemDescription: input.problemDescription,
        address: input.address,
        status: RequestStatus.OPEN,
        idempotencyKey: input.idempotencyKey,
        statusHistory: [
          {
            status: RequestStatus.OPEN,
            changedBy: customer._id,
            changedAt: new Date(),
            note: 'Request created by customer',
          },
        ],
      });
    } catch (err: any) {
      if (err?.code === 11000 && input.idempotencyKey) {
        const existing = await ServiceRequestModel.findOne({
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
      const owners = await UserModel.find({
        role: { $in: [UserRole.ADMIN, UserRole.OWNER] },
        isActive: true,
      });
      for (const owner of owners) {
        await NotificationModel.create({
          recipientUserId: owner._id,
          title: `New Request ${request.requestNumber}`,
          body: `${customer.name} raised a new request for ${snapshotTitle} at ${input.address}.`,
          type: NotificationType.SYSTEM,
          entityId: request._id,
          entityType: 'ServiceRequest',
        });
      }
    } catch (err) {
      console.warn('[RequestService] Notification delivery to owner failed:', err);
    }

    return request;
  }

  static async getRequestById(
    requestId: string,
    userId: string,
    role: UserRole
  ): Promise<any> {
    if (!Types.ObjectId.isValid(requestId)) {
      throw new Error('INVALID_REQUEST_ID');
    }

    const request = await ServiceRequestModel.findById(requestId).lean();
    if (!request) {
      throw new Error('REQUEST_NOT_FOUND');
    }

    if (isAdminRole(role)) {
      return request;
    }

    if (role === UserRole.CUSTOMER && request.customerId.toString() === userId) {
      return request;
    }

    if (
      role === UserRole.ENGINEER &&
      request.assignedEngineerId &&
      request.assignedEngineerId.toString() === userId
    ) {
      return request;
    }

    throw new Error('FORBIDDEN_REQUEST_ACCESS');
  }

  static async getCustomerRequests(
    customerId: string,
    pagination: PaginationParams,
    status?: RequestStatus
  ): Promise<{ items: any[]; total: number }> {
    const filter: Record<string, any> = { customerId: new Types.ObjectId(customerId) };
    if (status) {
      filter.status = status;
    }

    const [items, total] = await Promise.all([
      ServiceRequestModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      ServiceRequestModel.countDocuments(filter),
    ]);

    return { items, total };
  }

  static async getCustomerDashboardSummary(customerId: string) {
    const custId = new Types.ObjectId(customerId);
    const [totalOrders, activeOrders, doneOrders, recentOrders] = await Promise.all([
      ServiceRequestModel.countDocuments({ customerId: custId }),
      ServiceRequestModel.countDocuments({
        customerId: custId,
        status: { $in: [RequestStatus.OPEN, RequestStatus.ASSIGNED] },
      }),
      ServiceRequestModel.countDocuments({ customerId: custId, status: RequestStatus.RESOLVED }),
      ServiceRequestModel.find({ customerId: custId }).sort({ createdAt: -1 }).limit(5).lean(),
    ]);

    return {
      totalOrders,
      activeOrders,
      doneOrders,
      recentOrders,
    };
  }

  static async getAllRequests(
    pagination: PaginationParams,
    status?: RequestStatus,
    search?: string
  ): Promise<{ items: any[]; total: number }> {
    const filter: Record<string, any> = {};
    if (status) {
      filter.status = status;
    }
    if (search && search.trim()) {
      const safeRegex = new RegExp(escapeRegex(search.trim()), 'i');
      filter.$or = [
        { requestNumber: safeRegex },
        { customerNameSnapshot: safeRegex },
        { snapshotTitle: safeRegex },
        { address: safeRegex },
      ];
    }

    const [items, total] = await Promise.all([
      ServiceRequestModel.find(filter)
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit)
        .lean(),
      ServiceRequestModel.countDocuments(filter),
    ]);

    return { items, total };
  }

  static async getOwnerSummary() {
    const [newCount, activeCount, doneCount] = await Promise.all([
      ServiceRequestModel.countDocuments({ status: RequestStatus.OPEN }),
      ServiceRequestModel.countDocuments({ status: RequestStatus.ASSIGNED }),
      ServiceRequestModel.countDocuments({ status: RequestStatus.RESOLVED }),
    ]);

    return {
      newCount,
      activeCount,
      doneCount,
    };
  }

  static async assignEngineer(
    requestId: string,
    engineerId: string,
    ownerId: string
  ): Promise<IServiceRequest> {
    if (!Types.ObjectId.isValid(requestId)) {
      throw new Error('INVALID_REQUEST_ID');
    }
    if (!Types.ObjectId.isValid(engineerId)) {
      throw new Error('INVALID_ENGINEER_ID');
    }

    const engineer = await UserModel.findOne({ _id: engineerId, role: UserRole.ENGINEER, isActive: true });
    if (!engineer) {
      throw new Error('ENGINEER_NOT_FOUND_OR_INACTIVE');
    }

    const existing = await ServiceRequestModel.findById(requestId);
    if (!existing) {
      throw new Error('REQUEST_NOT_FOUND');
    }

    if (existing.status === RequestStatus.RESOLVED) {
      throw new Error('CANNOT_ASSIGN_RESOLVED_REQUEST');
    }

    const previousEngineerName = existing.assignedEngineerNameSnapshot;
    const now = new Date();
    const updated = await ServiceRequestModel.findOneAndUpdate(
      { _id: existing._id, status: { $ne: RequestStatus.RESOLVED } },
      {
        $set: {
          assignedEngineerId: engineer._id,
          assignedEngineerNameSnapshot: engineer.name,
          assignedAt: now,
          status: RequestStatus.ASSIGNED,
        },
        $push: {
          statusHistory: {
            status: RequestStatus.ASSIGNED,
            changedBy: new Types.ObjectId(ownerId),
            changedAt: now,
            note: previousEngineerName
              ? `Reassigned from ${previousEngineerName} to ${engineer.name}`
              : `Assigned to ${engineer.name}`,
          },
        },
      },
      { new: true }
    );

    if (!updated) {
      throw new Error('CANNOT_ASSIGN_RESOLVED_REQUEST');
    }

    // Notify Customer & Assigned Engineer
    try {
      await NotificationModel.create({
        recipientUserId: updated.customerId,
        title: 'Engineer Assigned',
        body: `${engineer.name} is assigned to your ${updated.snapshotTitle} request.`,
        type: NotificationType.ASSIGNMENT,
        entityId: updated._id,
        entityType: 'ServiceRequest',
      });

      await NotificationModel.create({
        recipientUserId: engineer._id,
        title: 'New Task Assigned',
        body: `You have been assigned to request ${updated.requestNumber}: ${updated.snapshotTitle}.`,
        type: NotificationType.ASSIGNMENT,
        entityId: updated._id,
        entityType: 'ServiceRequest',
      });
    } catch (err) {
      console.warn('[RequestService] Notification delivery on assignment failed:', err);
    }

    return updated;
  }

  static async resolveRequest(requestId: string, engineerId: string): Promise<IServiceRequest> {
    if (!Types.ObjectId.isValid(requestId)) {
      throw new Error('INVALID_REQUEST_ID');
    }

    const request = await ServiceRequestModel.findById(requestId);
    if (!request) {
      throw new Error('REQUEST_NOT_FOUND');
    }

    if (!request.assignedEngineerId || request.assignedEngineerId.toString() !== engineerId) {
      throw new Error('UNAUTHORIZED_ENGINEER');
    }

    if (request.status === RequestStatus.RESOLVED) {
      return request; // Idempotent resolution
    }

    if (request.status !== RequestStatus.ASSIGNED) {
      throw new Error('INVALID_STATUS_TRANSITION');
    }

    const now = new Date();
    const updated = await ServiceRequestModel.findOneAndUpdate(
      {
        _id: request._id,
        assignedEngineerId: new Types.ObjectId(engineerId),
        status: RequestStatus.ASSIGNED,
      },
      {
        $set: {
          status: RequestStatus.RESOLVED,
          resolvedAt: now,
        },
        $push: {
          statusHistory: {
            status: RequestStatus.RESOLVED,
            changedBy: new Types.ObjectId(engineerId),
            changedAt: now,
            note: 'Marked resolved by assigned engineer',
          },
        },
      },
      { new: true }
    );

    if (!updated) {
      const latest = await ServiceRequestModel.findById(requestId);
      if (latest && latest.status === RequestStatus.RESOLVED) {
        return latest;
      }
      throw new Error('INVALID_STATUS_TRANSITION');
    }

    // Notify Customer
    try {
      await NotificationModel.create({
        recipientUserId: updated.customerId,
        title: 'Request Resolved',
        body: `Your ${updated.snapshotTitle} request ${updated.requestNumber} is resolved. Please rate us!`,
        type: NotificationType.RESOLUTION,
        entityId: updated._id,
        entityType: 'ServiceRequest',
      });
    } catch (err) {
      console.warn('[RequestService] Notification delivery on resolution failed:', err);
    }

    return updated;
  }
}
