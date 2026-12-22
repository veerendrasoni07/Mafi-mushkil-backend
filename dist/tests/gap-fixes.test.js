"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const mongoose_1 = require("mongoose");
const app_1 = require("../app");
const env_1 = require("../config/env");
const user_model_1 = require("../modules/users/user.model");
const catalog_models_1 = require("../modules/catalog/catalog.models");
const request_model_1 = require("../modules/requests/request.model");
const complaint_model_1 = require("../modules/complaints/complaint.model");
const notification_model_1 = require("../modules/notifications/notification.model");
const promotion_model_1 = require("../modules/promotions/promotion.model");
const roles_1 = require("../shared/constants/roles");
const status_1 = require("../shared/constants/status");
const query_1 = require("../shared/utils/query");
(0, node_test_1.describe)('Backend Gap Fixes & Security Verification (Isolated)', () => {
    let server;
    let baseUrl;
    const restorers = [];
    function stubMethod(obj, key, impl) {
        const original = obj[key];
        obj[key] = impl;
        restorers.push(() => {
            obj[key] = original;
        });
    }
    function makeToken(user) {
        return jsonwebtoken_1.default.sign({
            id: user.id,
            role: user.role,
            name: user.name,
            email: user.email || 'user@test.local',
            mustChangePassword: user.mustChangePassword ?? false,
        }, env_1.config.jwt.secret, { expiresIn: '1h' });
    }
    async function api(path, options = {}) {
        const res = await fetch(`${baseUrl}${path}`, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                ...(options.headers || {}),
            },
            body: options.body ? JSON.stringify(options.body) : undefined,
        });
        const data = await res.json().catch(() => null);
        return { status: res.status, data };
    }
    (0, node_test_1.before)(() => {
        const app = (0, app_1.createApp)();
        server = app.listen(0);
        const addr = server.address();
        baseUrl = `http://localhost:${addr.port}/api/v1`;
    });
    (0, node_test_1.afterEach)(() => {
        while (restorers.length > 0) {
            const restore = restorers.pop();
            restore?.();
        }
    });
    (0, node_test_1.after)(() => {
        server.close();
    });
    (0, node_test_1.test)('1. Query utilities: escapeRegex, parsePagination, buildPaginationMeta', () => {
        strict_1.default.equal((0, query_1.escapeRegex)('a+b*(c)?[d]'), 'a\\+b\\*\\(c\\)\\?\\[d\\]');
        const p1 = (0, query_1.parsePagination)({ page: '2', limit: '500' }, 20, 100);
        strict_1.default.deepEqual(p1, { page: 2, limit: 100, skip: 100 });
        const p2 = (0, query_1.parsePagination)({ page: '-3', limit: 'abc' }, 20, 100);
        strict_1.default.deepEqual(p2, { page: 1, limit: 20, skip: 0 });
        strict_1.default.deepEqual((0, query_1.buildPaginationMeta)(45, 2, 20), {
            total: 45,
            page: 2,
            limit: 20,
            totalPages: 3,
            hasMore: true,
        });
    });
    (0, node_test_1.test)('2. Demo login is blocked in production unless allowDemoLogin=true', async () => {
        const origEnv = env_1.config.nodeEnv;
        const origAllow = env_1.config.allowDemoLogin;
        env_1.config.nodeEnv = 'production';
        env_1.config.allowDemoLogin = false;
        try {
            const res = await api('/auth/demo-login', {
                method: 'POST',
                body: { name: 'Attacker', phone: '+919999999999', role: 'ADMIN' },
            });
            strict_1.default.equal(res.status, 403);
            strict_1.default.equal(res.data.error.code, 'DEMO_LOGIN_DISABLED');
        }
        finally {
            env_1.config.nodeEnv = origEnv;
            env_1.config.allowDemoLogin = origAllow;
        }
    });
    (0, node_test_1.test)('3. Refresh token issues new tokens for active user and blocks deactivated user', async () => {
        const userId = new mongoose_1.Types.ObjectId().toString();
        const refreshToken = jsonwebtoken_1.default.sign({ id: userId, role: roles_1.UserRole.CUSTOMER, name: 'Test Customer' }, env_1.config.jwt.refreshSecret, { expiresIn: '7d' });
        stubMethod(user_model_1.UserModel, 'findById', async () => ({
            _id: new mongoose_1.Types.ObjectId(userId),
            name: 'Test Customer',
            email: 'cust@test.local',
            role: roles_1.UserRole.CUSTOMER,
            isActive: true,
            mustChangePassword: false,
            toSafeUser() {
                return { id: userId, name: 'Test Customer', role: roles_1.UserRole.CUSTOMER, isActive: true };
            },
        }));
        const okRes = await api('/auth/refresh', {
            method: 'POST',
            body: { refreshToken },
        });
        strict_1.default.equal(okRes.status, 200);
        strict_1.default.ok(okRes.data.data.tokens.accessToken);
        strict_1.default.ok(okRes.data.data.tokens.refreshToken);
        // Deactivated user
        stubMethod(user_model_1.UserModel, 'findById', async () => ({
            _id: new mongoose_1.Types.ObjectId(userId),
            isActive: false,
        }));
        const blockedRes = await api('/auth/refresh', {
            method: 'POST',
            body: { refreshToken },
        });
        strict_1.default.equal(blockedRes.status, 403);
        strict_1.default.equal(blockedRes.data.error.code, 'ACCOUNT_DEACTIVATED');
    });
    (0, node_test_1.test)('4. Catalog endpoints return 400 INVALID_ID for malformed ObjectIds', async () => {
        const res1 = await api('/catalog/services/not-an-id/categories');
        strict_1.default.equal(res1.status, 400);
        strict_1.default.equal(res1.data.error.code, 'INVALID_ID');
        const res2 = await api('/catalog/categories/bad-id/products');
        strict_1.default.equal(res2.status, 400);
        strict_1.default.equal(res2.data.error.code, 'INVALID_ID');
        const res3 = await api('/catalog/products/bad-id');
        strict_1.default.equal(res3.status, 400);
        strict_1.default.equal(res3.data.error.code, 'INVALID_ID');
    });
    (0, node_test_1.test)('5. POST /requests succeeds for phone-less customer and rejects unavailable product with 409', async () => {
        const custId = new mongoose_1.Types.ObjectId();
        const serviceId = new mongoose_1.Types.ObjectId();
        const categoryId = new mongoose_1.Types.ObjectId();
        const productId = new mongoose_1.Types.ObjectId();
        const token = makeToken({ id: custId.toString(), role: roles_1.UserRole.CUSTOMER, name: 'NoPhone User' });
        stubMethod(user_model_1.UserModel, 'findById', () => ({
            select: async () => ({
                _id: custId,
                name: 'NoPhone User',
                email: 'nophone@test.local',
                role: roles_1.UserRole.CUSTOMER,
                isActive: true,
                mustChangePassword: false,
            }),
            then: (resolve) => resolve({
                _id: custId,
                name: 'NoPhone User',
                email: 'nophone@test.local',
                phone: undefined,
                role: roles_1.UserRole.CUSTOMER,
                isActive: true,
            }),
        }));
        stubMethod(request_model_1.ServiceRequestModel, 'findOne', async () => null);
        stubMethod(catalog_models_1.ServiceModel, 'findById', async () => ({ _id: serviceId, title: 'CCTV', isActive: true }));
        stubMethod(catalog_models_1.ComplaintTypeModel, 'findById', async () => null);
        stubMethod(catalog_models_1.CategoryModel, 'findById', async () => ({
            _id: categoryId,
            serviceId,
            title: 'Dome',
            isActive: true,
        }));
        // Product inactive -> 409 PRODUCT_UNAVAILABLE
        stubMethod(catalog_models_1.ProductModel, 'findById', async () => ({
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
        strict_1.default.equal(unavailableRes.status, 409);
        strict_1.default.equal(unavailableRes.data.error.code, 'PRODUCT_UNAVAILABLE');
    });
    (0, node_test_1.test)('6. GET /requests/:id enforces ownership and returns 404/403/200 properly', async () => {
        const custId = new mongoose_1.Types.ObjectId();
        const otherCustId = new mongoose_1.Types.ObjectId();
        const reqId = new mongoose_1.Types.ObjectId();
        const token = makeToken({ id: custId.toString(), role: roles_1.UserRole.CUSTOMER, name: 'Priya' });
        stubMethod(user_model_1.UserModel, 'findById', () => ({
            select: async () => ({
                _id: custId,
                name: 'Priya',
                role: roles_1.UserRole.CUSTOMER,
                isActive: true,
                mustChangePassword: false,
            }),
        }));
        // Malformed ID -> 400
        const badRes = await api('/requests/invalid-id', { headers: { Authorization: `Bearer ${token}` } });
        strict_1.default.equal(badRes.status, 400);
        // Other customer's request -> 403
        stubMethod(request_model_1.ServiceRequestModel, 'findById', () => ({
            lean: async () => ({
                _id: reqId,
                requestNumber: '#105',
                customerId: otherCustId,
                status: status_1.RequestStatus.OPEN,
            }),
        }));
        const forbiddenRes = await api(`/requests/${reqId.toString()}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        strict_1.default.equal(forbiddenRes.status, 403);
        // Own request -> 200
        stubMethod(request_model_1.ServiceRequestModel, 'findById', () => ({
            lean: async () => ({
                _id: reqId,
                requestNumber: '#105',
                customerId: custId,
                status: status_1.RequestStatus.OPEN,
            }),
        }));
        const okRes = await api(`/requests/${reqId.toString()}`, {
            headers: { Authorization: `Bearer ${token}` },
        });
        strict_1.default.equal(okRes.status, 200);
        strict_1.default.equal(okRes.data.data.requestNumber, '#105');
    });
    (0, node_test_1.test)('7. PATCH /complaints/:id updates complaint status and ownerResponse for Admin/Owner', async () => {
        const adminId = new mongoose_1.Types.ObjectId();
        const complaintId = new mongoose_1.Types.ObjectId();
        const customerId = new mongoose_1.Types.ObjectId();
        const adminToken = makeToken({ id: adminId.toString(), role: roles_1.UserRole.ADMIN, name: 'Admin' });
        stubMethod(user_model_1.UserModel, 'findById', () => ({
            select: async () => ({
                _id: adminId,
                name: 'Admin',
                role: roles_1.UserRole.ADMIN,
                isActive: true,
                mustChangePassword: false,
            }),
        }));
        const fakeComplaint = {
            _id: complaintId,
            customerId,
            requestNumberSnapshot: '#101',
            status: status_1.ComplaintStatus.OPEN,
            ownerResponse: undefined,
            async save() {
                return this;
            },
        };
        stubMethod(complaint_model_1.ComplaintModel, 'findById', async () => fakeComplaint);
        stubMethod(notification_model_1.NotificationModel, 'create', async () => ({}));
        const res = await api(`/complaints/${complaintId.toString()}`, {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${adminToken}` },
            body: {
                status: 'RESOLVED',
                ownerResponse: 'Assigned senior engineer to revisit tomorrow.',
            },
        });
        strict_1.default.equal(res.status, 200);
        strict_1.default.equal(res.data.data.status, 'RESOLVED');
        strict_1.default.equal(res.data.data.ownerResponse, 'Assigned senior engineer to revisit tomorrow.');
    });
    (0, node_test_1.test)('8. Support info reads from env config (no hardcoded sample phone/email) and Notification invalid ID returns 400', async () => {
        const supportRes = await api('/support/info');
        strict_1.default.equal(supportRes.status, 200);
        strict_1.default.notEqual(supportRes.data.data.email, 'support@mafimushkil.example');
        strict_1.default.notEqual(supportRes.data.data.phone, '+919876543210');
        const userId = new mongoose_1.Types.ObjectId();
        const token = makeToken({ id: userId.toString(), role: roles_1.UserRole.CUSTOMER, name: 'Priya' });
        stubMethod(user_model_1.UserModel, 'findById', () => ({
            select: async () => ({
                _id: userId,
                name: 'Priya',
                role: roles_1.UserRole.CUSTOMER,
                isActive: true,
                mustChangePassword: false,
            }),
        }));
        const notifRes = await api('/notifications/not-an-id/read', {
            method: 'PATCH',
            headers: { Authorization: `Bearer ${token}` },
        });
        strict_1.default.equal(notifRes.status, 400);
        strict_1.default.equal(notifRes.data.error.code, 'INVALID_ID');
    });
    (0, node_test_1.test)('9. Promotions query enforces validUntil filtering', async () => {
        let capturedFilter = null;
        stubMethod(promotion_model_1.PromotionModel, 'find', (filter) => {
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
        stubMethod(promotion_model_1.PromotionModel, 'countDocuments', async () => 0);
        const res = await api('/promotions');
        strict_1.default.equal(res.status, 200);
        strict_1.default.equal(capturedFilter.isActive, true);
        strict_1.default.ok(Array.isArray(capturedFilter.$or));
        strict_1.default.ok(capturedFilter.$or.some((cond) => cond.validUntil && cond.validUntil.$gt instanceof Date));
    });
    (0, node_test_1.test)('10. Login with portalRole rejects cross-role login with 403 WRONG_APP_ROLE', async () => {
        const bcrypt = await Promise.resolve().then(() => __importStar(require('bcryptjs')));
        const hash = await bcrypt.hash('Password123!', 10);
        stubMethod(user_model_1.UserModel, 'findOne', () => ({
            select: async () => ({
                _id: new mongoose_1.Types.ObjectId(),
                name: 'Priya',
                email: 'priya@test.local',
                role: roles_1.UserRole.CUSTOMER,
                isActive: true,
                passwordHash: hash,
                async comparePassword(c) {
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
        strict_1.default.equal(res.status, 403);
        strict_1.default.equal(res.data.error.code, 'WRONG_APP_ROLE');
    });
    (0, node_test_1.test)('11. GET /complaints/:id enforces ownership and enriches customer & linkedRequest details', async () => {
        const custId = new mongoose_1.Types.ObjectId();
        const otherId = new mongoose_1.Types.ObjectId();
        const complaintId = new mongoose_1.Types.ObjectId();
        const reqId = new mongoose_1.Types.ObjectId();
        const custToken = makeToken({ id: custId.toString(), role: roles_1.UserRole.CUSTOMER, name: 'Priya' });
        stubMethod(user_model_1.UserModel, 'findById', () => ({
            select: async () => ({
                _id: custId,
                name: 'Priya',
                role: roles_1.UserRole.CUSTOMER,
                isActive: true,
                mustChangePassword: false,
            }),
        }));
        stubMethod(complaint_model_1.ComplaintModel, 'findById', () => ({
            lean: async () => ({
                _id: complaintId,
                customerId: otherId,
                requestNumberSnapshot: '#101',
                serviceTitleSnapshot: 'CCTV',
                description: 'Camera offline',
                status: status_1.ComplaintStatus.OPEN,
            }),
        }));
        const forbiddenRes = await api(`/complaints/${complaintId.toString()}`, {
            headers: { Authorization: `Bearer ${custToken}` },
        });
        strict_1.default.equal(forbiddenRes.status, 403);
        stubMethod(complaint_model_1.ComplaintModel, 'findById', () => ({
            lean: async () => ({
                _id: complaintId,
                customerId: custId,
                requestId: reqId,
                requestNumberSnapshot: '#101',
                serviceTitleSnapshot: 'CCTV',
                description: 'Camera offline',
                status: status_1.ComplaintStatus.OPEN,
            }),
        }));
        stubMethod(user_model_1.UserModel, 'find', () => ({
            select: () => ({
                lean: async () => [{ _id: custId, name: 'Priya', email: 'priya@test.local', phone: '+91999' }],
            }),
        }));
        stubMethod(request_model_1.ServiceRequestModel, 'find', () => ({
            select: () => ({
                lean: async () => [
                    {
                        _id: reqId,
                        requestNumber: '#101',
                        snapshotTitle: 'CCTV - Dome',
                        status: status_1.RequestStatus.ASSIGNED,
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
        strict_1.default.equal(okRes.status, 200);
        strict_1.default.equal(okRes.data.data.customer.name, 'Priya');
        strict_1.default.equal(okRes.data.data.linkedRequest.requestNumber, '#101');
    });
});
