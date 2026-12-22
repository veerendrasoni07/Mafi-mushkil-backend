import { Router } from 'express';
import {
  ComplaintController,
  CreateComplaintSchema,
  UpdateComplaintSchema,
} from './complaint.controller';
import { authenticate } from '../../middleware/auth.middleware';
import { authorizeRoles } from '../../middleware/rbac.middleware';
import { validateBody } from '../../middleware/validate.middleware';
import { UserRole } from '../../shared/constants/roles';

const router = Router();

// Customer creates complaint
router.post(
  '/',
  authenticate,
  authorizeRoles(UserRole.CUSTOMER),
  validateBody(CreateComplaintSchema),
  ComplaintController.create
);

// Customer lists own complaints
router.get(
  '/my',
  authenticate,
  authorizeRoles(UserRole.CUSTOMER),
  ComplaintController.getMyComplaints
);

// Admin / Owner lists all complaints
router.get(
  '/',
  authenticate,
  authorizeRoles(UserRole.ADMIN, UserRole.OWNER),
  ComplaintController.getAllComplaints
);

// Single complaint detail (Customer own or Admin/Owner)
router.get(
  '/:id',
  authenticate,
  authorizeRoles(UserRole.CUSTOMER, UserRole.ADMIN, UserRole.OWNER),
  ComplaintController.getComplaintById
);

// Admin / Owner reviews or responds to a complaint
router.patch(
  '/:id',
  authenticate,
  authorizeRoles(UserRole.ADMIN, UserRole.OWNER),
  validateBody(UpdateComplaintSchema),
  ComplaintController.updateComplaint
);

export default router;
