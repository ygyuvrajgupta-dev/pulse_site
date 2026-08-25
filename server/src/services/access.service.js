import prisma from '../config/db.js';
import { AppError } from '../middleware/errorHandler.js';

/**
 * Access Control Service.
 *
 * Model:
 *   - ADMIN users (role slug 'owner' | 'admin') bypass every panel check.
 *   - Regular users are granted per-SITE access via UserSiteAssignment.
 *   - Within an assigned site, each Panel carries a PanelLevel: NONE | READ | WORK.
 *   - A missing permission row is equivalent to NONE.
 */

export const ADMIN_ROLES = ['owner', 'admin'];

export const PANEL_LEVELS = {
  NONE: 0,
  READ: 1,
  WORK: 2,
};

/** Normalize any incoming level value ('read'/'work'/'none'). */
export function normalizeLevel(level) {
  const value = String(level || '').toUpperCase();
  if (!(value in PANEL_LEVELS)) {
    throw new AppError(`Invalid panel level: ${level}. Use NONE, READ or WORK.`, 400);
  }
  return value;
}

/** True when the request user may bypass panel checks (platform owner or org admin). */
export function isAdminUser(user) {
  if (!user) return false;
  if (user.isPlatformOwner) return true;
  return ADMIN_ROLES.includes(user.role?.slug);
}

/**
 * Effective access for one user: assigned sites + per-site panel levels.
 * @returns {{isAdmin:boolean, sites:Array, permissions:Object}}
 */
export async function getEffectiveAccess(userId, companyId) {
  const [assignments, panels] = await Promise.all([
    prisma.userSiteAssignment.findMany({
      where: { userId },
      include: {
        site: { select: { id: true, name: true, code: true, status: true } },
        permissions: { include: { panel: { select: { key: true } } } },
      },
    }),
    prisma.panel.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
  ]);

  const permissions = {};
  for (const assignment of assignments) {
    const sitePerms = {};
    for (const perm of assignment.permissions) {
      if (perm.level && perm.level !== 'NONE') {
        sitePerms[perm.panel.key] = perm.level;
      }
    }
    permissions[assignment.siteId] = sitePerms;
  }

  return {
    sites: assignments.map((a) => a.site),
    permissions,
    panels: panels.map((p) => ({ key: p.key, name: p.name })),
  };
}

/** Admin-facing view: company site list with assigned flags + full matrix rows. */
export async function getUserAccessDetail(companyId, userId) {
  const user = await prisma.user.findFirst({
    where: { id: userId, companyId },
    select: { id: true, name: true, email: true, status: true, role: { select: { id: true, name: true, slug: true } } },
  });
  if (!user) throw new AppError('User not found', 404);

  const [sites, panels, assignments] = await Promise.all([
    prisma.site.findMany({
      where: { companyId },
      select: { id: true, name: true, code: true, status: true },
      orderBy: { name: 'asc' },
    }),
    prisma.panel.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }),
    prisma.userSiteAssignment.findMany({
      where: { userId },
      include: { permissions: { include: { panel: { select: { key: true } } } } },
    }),
  ]);

  const matrix = [];
  for (const assignment of assignments) {
    for (const panel of panels) {
      const found = assignment.permissions.find((p) => p.panel.key === panel.key);
      matrix.push({ siteId: assignment.siteId, panelKey: panel.key, level: found ? found.level : 'NONE' });
    }
  }

  return {
    user,
    isAdmin: isAdminUser({ role: user.role }),
    panels: panels.map((p) => ({ key: p.key, name: p.name })),
    sites,
    assignedSiteIds: assignments.map((a) => a.siteId),
    matrix,
  };
}

/** Validate that every siteId exists within the company. */
export async function assertSitesInCompany(companyId, siteIds = []) {
  if (!siteIds.length) return [];
  const sites = await prisma.site.findMany({ where: { companyId, id: { in: siteIds } } });
  if (sites.length !== new Set(siteIds).size) {
    throw new AppError('One or more sites do not belong to your organization', 400);
  }
  return sites;
}

/** Resolve panel keys -> ids (400 on unknown key). */
export async function resolvePanelIds(panelKeys = []) {
  if (!panelKeys.length) return {};
  const panels = await prisma.panel.findMany({ where: { key: { in: panelKeys } } });
  const map = {};
  for (const p of panels) map[p.key] = p.id;
  for (const key of panelKeys) {
    if (!map[key]) throw new AppError(`Unknown panel: ${key}`, 400);
  }
  return map;
}

/** Replace a user's site assignments (permissions of removed sites cascade away). */
export async function replaceUserSites({ companyId, userId, siteIds, assignedById }) {
  const user = await prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true } });
  if (!user) throw new AppError('User not found', 404);

  const uniqueSiteIds = [...new Set(siteIds || [])];
  await assertSitesInCompany(companyId, uniqueSiteIds);

  const count = await prisma.$transaction(async (tx) => {
    await tx.userPermission.deleteMany({ where: { userId, siteId: { notIn: uniqueSiteIds } } });
    await tx.userSiteAssignment.deleteMany({ where: { userId, siteId: { notIn: uniqueSiteIds } } });
    if (uniqueSiteIds.length) {
      await tx.userSiteAssignment.createMany({
        data: uniqueSiteIds.map((siteId) => ({ userId, siteId, assignedById: assignedById || null })),
        skipDuplicates: true,
      });
    }
    return tx.userSiteAssignment.count({ where: { userId } });
  });

  return { assignedSiteCount: count };
}

/**
 * Upsert per-site panel levels; entries sent as NONE are deleted (absence = NONE).
 * entries: [{ siteId, panelKey, level }]
 */
export async function upsertUserPanels({ companyId, userId, entries }) {
  const user = await prisma.user.findFirst({ where: { id: userId, companyId }, select: { id: true } });
  if (!user) throw new AppError('User not found', 404);
  if (!Array.isArray(entries)) throw new AppError('permissions[] payload required', 400);

  const normalized = entries.map((entry) => ({
    siteId: entry.siteId,
    panelKey: String(entry.panelKey),
    level: normalizeLevel(entry.level),
  }));

  const assigned = await prisma.userSiteAssignment.findMany({
    where: { userId, site: { companyId } },
    select: { siteId: true },
  });
  const assignedSet = new Set(assigned.map((a) => a.siteId));
  for (const entry of normalized) {
    if (!assignedSet.has(entry.siteId)) {
      throw new AppError(`Site ${entry.siteId} is not assigned to this user`, 400);
    }
  }

  const panelMap = await resolvePanelIds([...new Set(normalized.map((e) => e.panelKey))]);

  await prisma.$transaction(async (tx) => {
    for (const { siteId, panelKey, level } of normalized) {
      const panelId = panelMap[panelKey];
      if (level === 'NONE') {
        await tx.userPermission.deleteMany({ where: { userId, siteId, panelId } });
        continue;
      }
      await tx.userPermission.upsert({
        where: { userId_siteId_panelId: { userId, siteId, panelId } },
        update: { level },
        create: { userId, siteId, panelId, level },
      });
    }
  });

  return getEffectiveAccess(userId, companyId);
}
