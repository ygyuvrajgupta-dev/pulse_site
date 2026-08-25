import { response } from '../utils/response.js';
import prisma from '../config/db.js';
import * as accessService from '../services/access.service.js';

/**
 * Access-control endpoints.
 * Mounted under /api/v1/company (see company-admin.routes.js).
 */

/**
 * GET /company/access/me
 * Any authenticated user: their own effective access matrix.
 */
export async function getMyAccess(req, res, next) {
  try {
    const base = await accessService.getEffectiveAccess(req.user.id, req.user.companyId);
    return response.success(res, {
      isAdmin: accessService.isAdminUser(req.user),
      ...base,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /company/access/meta
 * ADMIN only: company sites + global panel catalog (for the user editor).
 */
export async function getAccessMeta(req, res, next) {
  try {
    const [sites, panels] = await Promise.all([
      prisma.site.findMany({
        where: { companyId: req.user.companyId },
        select: { id: true, name: true, code: true, status: true },
        orderBy: { name: 'asc' },
      }),
      prisma.panel.findMany({
        where: { isActive: true },
        select: { key: true, name: true, sortOrder: true },
        orderBy: { sortOrder: 'asc' },
      }),
    ]);
    return response.success(res, { sites, panels });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /company/users/:id/access
 * ADMIN only: full editing view for one user.
 */
export async function getUserAccess(req, res, next) {
  try {
    const detail = await accessService.getUserAccessDetail(req.user.companyId, req.params.id);
    return response.success(res, detail);
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /company/users/:id/sites
 * ADMIN only. Body: { siteIds: string[] } — replaces assignments.
 */
export async function replaceUserSites(req, res, next) {
  try {
    const { siteIds = [] } = req.body;
    const result = await accessService.replaceUserSites({
      companyId: req.user.companyId,
      userId: req.params.id,
      siteIds,
      assignedById: req.user.id,
    });
    return response.success(res, result, 'Site assignments updated');
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /company/users/:id/panels
 * ADMIN only. Body: { permissions: [{ siteId, panelKey, level }] }
 */
export async function upsertUserPanels(req, res, next) {
  try {
    const { permissions = [] } = req.body;
    const access = await accessService.upsertUserPanels({
      companyId: req.user.companyId,
      userId: req.params.id,
      entries: permissions,
    });
    return response.success(res, { isAdmin: false, ...access }, 'Panel permissions updated');
  } catch (error) {
    next(error);
  }
}
