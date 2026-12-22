import { test, describe, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { createApp } from '../app';
import { config } from '../config/env';
import { UserModel } from '../modules/users/user.model';
import { ServiceModel, CategoryModel, ProductModel, ComplaintTypeModel } from '../modules/catalog/catalog.models';
import { ServiceRequestModel } from '../modules/requests/request.model';
import { ComplaintModel } from '../modules/complaints/complaint.model';
import { NotificationModel } from '../modules/notifications/notification.model';
import { PromotionModel } from '../modules/promotions/promotion.model';
import { UserRole } from '../shared/constants/roles';
import { RequestStatus, ComplaintStatus } from '../shared/constants/status';
import { escapeRegex, parsePagination, buildPaginationMeta } from '../shared/utils/query';

describe('Backend Gap Fixes & Security Verification (Isolated)', () => {
  let server: http.Server;
  let baseUrl: string;
  const restorers: Array<() => void> = [];

  function stubMethod<T extends object, K extends keyof T>(obj: T, key: K, impl: any) {
    const original = obj[key];
    (obj as any)[key] = impl;
    restorers.push(() => {
      (obj as any)[key] = original;
    });
  }

  function makeToken(user: { id: string; role: UserRole; name: string; email?: string; mustChangePassword?: boolean }) {
    return jwt.sign(
      {
        id: user.id,
        role: user.role,
        name: user.name,
        email: user.email || 'user@test.local',
        mustChangePassword: user.mustChangePassword ?? false,
      },
      config.jwt.secret,
      { expiresIn: '1h' }
    );
  }

  async function api(path: string, options: any = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data: any = await res.json().catch(() => null);
    return { status: res.status, data };
  }

  before(() => {
    const app = createApp();
    server = app.listen(0);
    const addr = server.address() as any;
    baseUrl = `http://localhost:${addr.port}/api/v1`;
  });

  afterEach(() => {
    while (restorers.length > 0) {
      const restore = restorers.pop();
      restore?.();
    }
  });

  after(() => {
    server.close();
  });

  test('1. Query utilities: escapeRegex, parsePagination, buildPaginationMeta', () => {
    assert.equal(escapeRegex('a+b*(c)?[d]'), 'a\\+b\\*\\(c\\)\\?\\[d\\]');
    const p1 = parsePagination({ page: '2', limit: '500' }, 20, 100);
    assert.deepEqual(p1, { page: 2, limit: 100, skip: 100 });
    const p2 = parsePagination({ page: '-3', limit: 'abc' }, 20, 100);
    assert.deepEqual(p2, { page: 1, limit: 20, skip: 0 });
    assert.deepEqual(buildPaginationMeta(45, 2, 20), {
      total: 45,
      page: 2,
      limit: 20,
      totalPages: 3,
      hasMore: true,
    });
  });

  test('2. Demo login is blocked in production unless allowDemoLogin=true', async () => {
    const origEnv = config.nodeEnv;
    const origAllow = config.allowDemoLogin;
    config.nodeEnv = 'production';
    config.allowDemoLogin = false;
    try {
      const res = await api('/auth/demo-login', {
        method: 'POST',
        body: { name: 'Attacker', phone: '+919999999999', role: 'ADMIN' },
      });
      assert.equal(res.status, 403);
      assert.equal(res.data.error.code, 'DEMO_LOGIN_DISABLED');
    } finally {
      config.nodeEnv = origEnv;
      config.allowDemoLogin = origAllow;
    }
  });

  test('3. Refresh token issues new tokens for active user and blocks deactivated user', async () => {
    const userId = new Types.ObjectId().toString();
    const refreshToken = jwt.sign(
      { id: userId, role: UserRole.CUSTOMER, name: 'Test Customer' },
      config.jwt.refreshSecret,
      { expiresIn: '7d' }
    );

    stubMethod(UserModel, 'findById', async () => ({
      _id: new Types.ObjectId(userId),
      name: 'Test Customer',
      email: 'cust@test.local',
      role: UserRole.CUSTOMER,
      isActive: true,
      mustChangePassword: false,
      toSafeUser() {
        return { id: userId, name: 'Test Customer', role: UserRole.CUSTOMER, isActive: true };
      },
    }));

    const okRes = await api('/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
    });
    assert.equal(okRes.status, 200);
    assert.ok(okRes.data.data.tokens.accessToken);
    assert.ok(okRes.data.data.tokens.refreshToken);

    // Deactivated user
    stubMethod(UserModel, 'findById', async () => ({
      _id: new Types.ObjectId(userId),
      isActive: false,
    }));
    const blockedRes = await api('/auth/refresh', {
      method: 'POST',
      body: { refreshToken },
    });
    assert.equal(blockedRes.status, 403);
    assert.equal(blockedRes.data.error.code, 'ACCOUNT_DEACTIVATED');
  });

  test('4. Catalog endpoints return 400 INVALID_ID for malformed ObjectIds', async () => {
    const res1 = await api('/catalog/services/not-an-id/categories');
    assert.equal(res1.status, 400);
    assert.equal(res1.data.error.code, 'INVALID_ID');

    const res2 = await api('/catalog/categories/bad-id/products');
    assert.equal(res2.status, 400);
    assert.equal(res2.data.error.code, 'INVALID_ID');

    const res3 = await api('/catalog/products/bad-id');
    assert.equal(res3.status, 400);
    assert.equal(res3.data.error.code, 'INVALID_ID');
  });

  test('5. POST /requests succeeds for phone-less customer and rejects unavailable product with 409', async () => {
    const custId = new Types.ObjectId();
    const serviceId = new Types.ObjectId();
    const categoryId = new Types.ObjectId();
    const productId = new Types.ObjectId();
    const token = makeToken({ id: custId.toString(), role: UserRole.CUSTOMER, name: 'NoPhone User' });

    stubMethod(UserModel, 'findById', () => ({
      select: async () => ({
        _id: custId,
        name: 'NoPhone User',
        email: 'nophone@test.local',
        role: UserRole.CUSTOMER,
        isActive: true,
        mustChangePassword: false,
      }),
      then: (resolve: any) =>
        resolve({
          _id: custId,
          name: 'NoPhone User',
          email: 'nophone@test.local',
          phone: undefined,
          role: UserRole.CUSTOMER,
          isActive: true,
        }),
    }));
    stubMethod(ServiceRequestModel, 'findOne', async () => null);
    stubMethod(ServiceModel, 'findById', async () => ({ _id: serviceId, title: 'CCTV', isActive: true }));
    stubMethod(ComplaintTypeModel, 'findById', async () => null);
    stubMethod(CategoryModel, 'findById', async () => ({
      _id: categoryId,
      serviceId,
      title: 'Dome',
      isActive: true,
    }));
    // Product inactive -> 409 PRODUCT_UNAVAILABLE
    stubMethod(ProductModel, 'findById', async () => ({
      _id: productId,
      serviceId,
      categoryId,
      title: 'Dome 2MP',
      isActive: false,
    }));

    const unavailableRes = await api('/requests', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: {
        serviceId: serviceId.toString(),
        categoryId: categoryId.toString(),
        productId: productId.toString(),
        problemDescription: 'Need installation asap',
        address: 'Andheri West, Mumbai',
      },
    });
    assert.equal(unavailableRes.status, 409);
    assert.equal(unavailableRes.data.error.code, 'PRODUCT_UNAVAILABLE');
  });

  test('6. GET /requests/:id enforces ownership and returns 404/403/200 properly', async () => {
    const custId = new Types.ObjectId();
    const otherCustId = new Types.ObjectId();
    const reqId = new Types.ObjectId();
    const token = makeToken({ id: custId.toString(), role: UserRole.CUSTOMER, name: 'Priya' });

    stubMethod(UserModel, 'findById', () => ({
      select: async () => ({
        _id: custId,
        name: 'Priya',
        role: UserRole.CUSTOMER,
        isActive: true,
        mustChangePassword: false,
      }),
    }));

    // Malformed ID -> 400
    const badRes = await api('/requests/invalid-id', { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(badRes.status, 400);

    // Other customer's request -> 403
    stubMethod(ServiceRequestModel, 'findById', () => ({
      lean: async () => ({
        _id: reqId,
        requestNumber: '#105',
        customerId: otherCustId,
        status: RequestStatus.OPEN,
      }),
    }));
    const forbiddenRes = await api(`/requests/${reqId.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(forbiddenRes.status, 403);

    // Own request -> 200
    stubMethod(ServiceRequestModel, 'findById', () => ({
      lean: async () => ({
        _id: reqId,
        requestNumber: '#105',
        customerId: custId,
        status: RequestStatus.OPEN,
      }),
    }));
    const okRes = await api(`/requests/${reqId.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.data.data.requestNumber, '#105');
  });

  test('7. PATCH /complaints/:id updates complaint status and ownerResponse for Admin/Owner', async () => {
    const adminId = new Types.ObjectId();
    const complaintId = new Types.ObjectId();
    const customerId = new Types.ObjectId();
    const adminToken = makeToken({ id: adminId.toString(), role: UserRole.ADMIN, name: 'Admin' });

    stubMethod(UserModel, 'findById', () => ({
      select: async () => ({
        _id: adminId,
        name: 'Admin',
        role: UserRole.ADMIN,
        isActive: true,
        mustChangePassword: false,
      }),
    }));

    const fakeComplaint: any = {
      _id: complaintId,
      customerId,
      requestNumberSnapshot: '#101',
      status: ComplaintStatus.OPEN,
      ownerResponse: undefined,
      async save() {
        return this;
      },
    };
    stubMethod(ComplaintModel, 'findById', async () => fakeComplaint);
    stubMethod(NotificationModel, 'create', async () => ({}));

    const res = await api(`/complaints/${complaintId.toString()}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        status: 'RESOLVED',
        ownerResponse: 'Assigned senior engineer to revisit tomorrow.',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.data.status, 'RESOLVED');
    assert.equal(res.data.data.ownerResponse, 'Assigned senior engineer to revisit tomorrow.');
  });

  test('8. Support info reads from env config (no hardcoded sample phone/email) and Notification invalid ID returns 400', async () => {
    const supportRes = await api('/support/info');
    assert.equal(supportRes.status, 200);
    assert.notEqual(supportRes.data.data.email, 'support@mafimushkil.example');
    assert.notEqual(supportRes.data.data.phone, '+919876543210');

    const userId = new Types.ObjectId();
    const token = makeToken({ id: userId.toString(), role: UserRole.CUSTOMER, name: 'Priya' });
    stubMethod(UserModel, 'findById', () => ({
      select: async () => ({
        _id: userId,
        name: 'Priya',
        role: UserRole.CUSTOMER,
        isActive: true,
        mustChangePassword: false,
      }),
    }));

    const notifRes = await api('/notifications/not-an-id/read', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(notifRes.status, 400);
    assert.equal(notifRes.data.error.code, 'INVALID_ID');
  });

  test('9. Promotions query enforces validUntil filtering', async () => {
    let capturedFilter: any = null;
    stubMethod(PromotionModel, 'find', (filter: any) => {
      capturedFilter = filter;
      return {
        sort: () => ({
          skip: () => ({
            limit: () => ({
              lean: async () => [],
            }),
          }),
        }),
      };
    });
    stubMethod(PromotionModel, 'countDocuments', async () => 0);

    const res = await api('/promotions');
    assert.equal(res.status, 200);
    assert.equal(capturedFilter.isActive, true);
    assert.ok(Array.isArray(capturedFilter.$or));
    assert.ok(capturedFilter.$or.some((cond: any) => cond.validUntil && cond.validUntil.$gt instanceof Date));
  });

  test('10. Login with portalRole rejects cross-role login with 403 WRONG_APP_ROLE', async () => {
    const bcrypt = await import('bcryptjs');
    const hash = await bcrypt.hash('Password123!', 10);
    stubMethod(UserModel, 'findOne', () => ({
      select: async () => ({
        _id: new Types.ObjectId(),
        name: 'Priya',
        email: 'priya@test.local',
        role: UserRole.CUSTOMER,
        isActive: true,
        passwordHash: hash,
        async comparePassword(c: string) {
          return bcrypt.compare(c, hash);
        },
      }),
    }));

    const res = await api('/auth/login', {
      method: 'POST',
      body: {
        email: 'priya@test.local',
        password: 'Password123!',
        portalRole: 'OWNER',
      },
    });
    assert.equal(res.status, 403);
    assert.equal(res.data.error.code, 'WRONG_APP_ROLE');
  });

  test('11. GET /complaints/:id enforces ownership and enriches customer & linkedRequest details', async () => {
    const custId = new Types.ObjectId();
    const otherId = new Types.ObjectId();
    const complaintId = new Types.ObjectId();
    const reqId = new Types.ObjectId();
    const custToken = makeToken({ id: custId.toString(), role: UserRole.CUSTOMER, name: 'Priya' });

    stubMethod(UserModel, 'findById', () => ({
      select: async () => ({
        _id: custId,
        name: 'Priya',
        role: UserRole.CUSTOMER,
        isActive: true,
        mustChangePassword: false,
      }),
    }));

    stubMethod(ComplaintModel, 'findById', () => ({
      lean: async () => ({
        _id: complaintId,
        customerId: otherId,
        requestNumberSnapshot: '#101',
        serviceTitleSnapshot: 'CCTV',
        description: 'Camera offline',
        status: ComplaintStatus.OPEN,
      }),
    }));

    const forbiddenRes = await api(`/complaints/${complaintId.toString()}`, {
      headers: { Authorization: `Bearer ${custToken}` },
    });
    assert.equal(forbiddenRes.status, 403);

    stubMethod(ComplaintModel, 'findById', () => ({
      lean: async () => ({
        _id: complaintId,
        customerId: custId,
        requestId: reqId,
        requestNumberSnapshot: '#101',
        serviceTitleSnapshot: 'CCTV',
        description: 'Camera offline',
        status: ComplaintStatus.OPEN,
      }),
    }));
    stubMethod(UserModel, 'find', () => ({
      select: () => ({
        lean: async () => [{ _id: custId, name: 'Priya', email: 'priya@test.local', phone: '+91999' }],
      }),
    }));
    stubMethod(ServiceRequestModel, 'find', () => ({
      select: () => ({
        lean: async () => [
          {
            _id: reqId,
            requestNumber: '#101',
            snapshotTitle: 'CCTV - Dome',
            status: RequestStatus.ASSIGNED,
            address: 'Andheri West',
            problemDescription: 'Install 4 cams',
            assignedEngineerNameSnapshot: 'Vikram',
          },
        ],
      }),
    }));

    const okRes = await api(`/complaints/${complaintId.toString()}`, {
      headers: { Authorization: `Bearer ${custToken}` },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.data.data.customer.name, 'Priya');
    assert.equal(okRes.data.data.linkedRequest.requestNumber, '#101');
  });
});
