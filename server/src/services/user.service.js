import crypto from 'crypto';
import { response } from '../utils/response.js';
import { AppError } from '../middleware/errorHandler.js';
import prisma from '../config/db.js';
import { hashPassword } from '../utils/hashPassword.js';
import sendEmail from '../utils/sendEmail.js';
import {
  assertSitesInCompany,
  resolvePanelIds,
  normalizeLevel,
} from './access.service.js';

/**
 * Strip sensitive fields before any user record leaves the API.
 */
function sanitizeUser(user) {
  if (!user) return user;
  const { password, passwordResetToken, passwordResetExpires, ...safe } = user;
  return safe;
}

/** URL-safe temporary password (shared with the admin exactly once). */
function generateTempPassword() {
  return crypto.randomBytes(9).toString('base64url');
}

/**
 * Get all users for a company
 */
export async function getUsers(req, res, next) {
  try {
    const companyId = req.user.companyId;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const search = req.query.search || '';
    const status = req.query.status;

    const skip = (page - 1) * limit;
    const where = { companyId };

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (status) {
      where.status = status;
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          role: true,
          employee: true,
        },
      }),
      prisma.user.count({ where }),
    ]);

    return response.success(res, {
      users: users.map(sanitizeUser),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Get user by ID
 */
export async function getUserById(req, res, next) {
  try {
    const { id } = req.params;
    const companyId = req.user.companyId;

    const user = await prisma.user.findFirst({
      where: { id, companyId },
      include: {
        role: true,
        employee: true,
      },
    });

    if (!user) {
      throw new AppError('User not found', 404);
    }

    return response.success(res, sanitizeUser(user));
  } catch (error) {
    next(error);
  }
}

/**
 * Create a new user.
 * ADMIN payload: email, name, password? | generatePassword?, phone?, roleId?,
 *                status?, jobTitle? ("job purpose"), departmentId?,
 *                siteIds?: string[], permissions?: [{siteId, panelKey, level}]
 * When no password is supplied a temporary one is generated, returned ONCE in
 * this response only, and the user must change it at first login
 * (mustChangePassword=true).
 */
export async function createUser(req, res, next) {
  try {
    const companyId = req.user.companyId;
    const {
      email,
      password,
      name,
      phone,
      roleId,
      status,
      avatar,
      jobTitle,
      departmentId,
      siteIds = [],
      permissions = [],
    } = req.body;

    if (!email || !name) {
      throw new AppError('Email and name are required', 400);
    }

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      throw new AppError('User with this email already exists', 409);
    }

    if (!password && req.body.generatePassword === false) {
      throw new AppError('Provide a password or allow generation', 400);
    }

    const tempPassword = password || generateTempPassword();
    const hashedPassword = await hashPassword(tempPassword);

    // Validate sites belong to this org; resolve panel keys up front so the
    // transaction below never fails halfway through.
    const validSites = await assertSitesInCompany(companyId, siteIds);
    const assignedSiteIds = validSites.map((s) => s.id);
    const panelMap = await resolvePanelIds(permissions.map((p) => p.panelKey));
    const normalizedPerms = permissions
      .filter((p) => normalizeLevel(p.level) !== 'NONE' && assignedSiteIds.includes(p.siteId))
      .map((p) => ({
        siteId: p.siteId,
        panelId: panelMap[p.panelKey],
        level: normalizeLevel(p.level),
      }));

    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          password: hashedPassword,
          name,
          phone,
          avatar,
          companyId,
          roleId: roleId || null,
          status: status || 'ACTIVE',
          mustChangePassword: !password,
        },
        include: { role: true },
      });

      if (jobTitle || departmentId) {
        await tx.employee.create({
          data: {
            userId: created.id,
            companyId,
            jobTitle: jobTitle || null,
            departmentId: departmentId || null,
          },
        });
      }

      if (assignedSiteIds.length) {
        await tx.userSiteAssignment.createMany({
          data: assignedSiteIds.map((siteId) => ({
            userId: created.id,
            siteId,
            assignedById: req.user.id,
          })),
        });
      }

      if (normalizedPerms.length) {
        await tx.userPermission.createMany({
          data: normalizedPerms.map((p) => ({ ...p, userId: created.id })),
        });
      }

      return created;
    });

    const safe = sanitizeUser(user);
    // The temporary password is returned exactly once, to the admin only.
    return response.success(
      res,
      password ? { user: safe } : { user: safe, tempPassword },
      'User created successfully',
      201
    );
  } catch (error) {
    next(error);
  }
}

/**
 * Update user
 */
export async function updateUser(req, res, next) {
  try {
    const { id } = req.params;
    const companyId = req.user.companyId;
    const { name, phone, roleId, status, avatar } = req.body;

    const user = await prisma.user.findFirst({
      where: { id, companyId },
    });

    if (!user) {
      throw new AppError('User not found', 404);
    }

    const updatedUser = await prisma.user.update({
      where: { id },
      data: { name, phone, roleId, status, avatar },
      include: { role: true },
    });

    return response.success(res, sanitizeUser(updatedUser), 'User updated successfully');
  } catch (error) {
    next(error);
  }
}

/**
 * Delete user
 */
export async function deleteUser(req, res, next) {
  try {
    const { id } = req.params;
    const companyId = req.user.companyId;

    const user = await prisma.user.findFirst({
      where: { id, companyId },
    });

    if (!user) {
      throw new AppError('User not found', 404);
    }

    await prisma.user.delete({ where: { id } });

    return response.success(res, null, 'User deleted successfully');
  } catch (error) {
    next(error);
  }
}

/**
 * Invite user via email
 */
export async function inviteUser(req, res, next) {
  try {
    const companyId = req.user.companyId;
    const { email, name, roleId } = req.body;

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      throw new AppError('User with this email already exists', 409);
    }

    // Create user with pending status
    const user = await prisma.user.create({
      data: {
        email,
        name,
        companyId,
        roleId,
        password: await hashPassword(Math.random().toString(36).slice(-8)),
        status: 'PENDING_VERIFICATION',
      },
    });

    // Send invitation email
    try {
      await sendEmail.sendEmail(
        email,
        'Invitation to join Site Pulse',
        `<p>You have been invited to join ${req.user.companyId}. Please complete your registration.</p>`
      );
    } catch (emailError) {
      console.error('Failed to send invitation email:', emailError);
    }

    return response.success(res, sanitizeUser(user), 'Invitation sent successfully', 201);
  } catch (error) {
    next(error);
  }
}