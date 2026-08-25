import { AppError } from './errorHandler.js';
import { getEffectiveAccess, isAdminUser, PANEL_LEVELS } from '../services/access.service.js';

/**
 * Access-control middleware.
 *
 * Chain: protect -> resolveAccess -> requirePanel(panelKey, minLevel)
 * Authorization is enforced HERE on the backend; frontend hiding is cosmetic.
 */

/**
 * Loads the caller's effective access (sites + per-site panel matrix) once
 * per request and attaches it as req.access. ADMINs bypass all checks.
 */
export async function resolveAccess(req, res, next) {
  if (!req.user) {
    return next(new AppError('Authentication required', 401));
  }

  if (isAdminUser(req.user)) {
    req.access = { isAdmin: true, sites: [], permissions: {} };
    return next();
  }

  try {
    const access = await getEffectiveAccess(req.user.id, req.user.companyId);
    req.access = { isAdmin: false, ...access };
    next();
  } catch (error) {
    next(error);
  }
}

function levelSufficient(actual, required) {
  return PANEL_LEVELS[actual] >= PANEL_LEVELS[required];
}

/**
 * Route guard: requires at least `minLevel` on `panelKey` in ANY assigned site.
 * Usage: router.get('/', requirePanel('site', 'READ'), handler)
 */
export function requirePanel(panelKey, minLevel = 'READ') {
  const required = String(minLevel).toUpperCase();
  if (!(required in PANEL_LEVELS)) {
    throw new Error(`Invalid required level for panel ${panelKey}: ${minLevel}`);
  }

  return (req, res, next) => {
    const access = req.access;
    if (!access) {
      return next(new AppError('Access context missing. Is resolveAccess mounted?', 500));
    }
    if (access.isAdmin) {
      return next();
    }
    for (const sitePerms of Object.values(access.permissions)) {
      const level = sitePerms[panelKey];
      if (level && levelSufficient(level, required)) {
        return next();
      }
    }
    return next(new AppError(`You do not have ${required} access to the ${panelKey} panel`, 403));
  };
}

/**
 * Site-scoped guard: verifies :siteId param / ?siteId / body.siteId belongs to
 * the caller's assignments AND grants at least `minLevel` on `panelKey`.
 */
export function assertSiteAccess(panelKey, minLevel = 'READ') {
  const required = String(minLevel).toUpperCase();

  return (req, res, next) => {
    const access = req.access;
    if (!access) {
      return next(new AppError('Access context missing. Is resolveAccess mounted?', 500));
    }
    if (access.isAdmin) {
      return next();
    }

    const siteId = req.params.siteId || req.params.id || req.query.siteId || req.body?.siteId;
    if (!siteId) {
      return next(new AppError('Site context required', 400));
    }

    // Tenant isolation first: never reveal whether a foreign-org site exists.
    const sitePerms = access.permissions[siteId];
    if (!sitePerms || !levelSufficient(sitePerms[panelKey] || 'NONE', required)) {
      return next(new AppError('You do not have access to this site', 403));
    }
    return next();
  };
}

/**
 * Convenience guard for whole routers: READ satisfies safe methods
 * (GET/HEAD/OPTIONS); every mutating method requires WORK.
 * Usage: router.use(protect, resolveAccess, requirePanelAuto('crm'))
 */
export function requirePanelAuto(panelKey) {
  return (req, res, next) => {
    const access = req.access;
    if (!access) {
      return next(new AppError('Access context missing. Is resolveAccess mounted?', 500));
    }
    if (access.isAdmin) {
      return next();
    }
    const method = String(req.method || 'GET').toUpperCase();
    const required =
      method === 'GET' || method === 'HEAD' || method === 'OPTIONS' ? 'READ' : 'WORK';

    for (const sitePerms of Object.values(access.permissions)) {
      const level = sitePerms[panelKey];
      if (level && levelSufficient(level, required)) {
        return next();
      }
    }
    return next(new AppError(`You do not have ${required} access to the ${panelKey} panel`, 403));
  };
}
