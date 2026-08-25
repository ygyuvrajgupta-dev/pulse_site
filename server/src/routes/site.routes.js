import { Router } from "express";
import {
  getSites,
  getSiteById,
  createSite,
  updateSite,
  deleteSite,
  getSiteStats,
} from "../services/site.service.js";
import { protect } from "../middleware/auth.middleware.js";
import {
  resolveAccess,
  requirePanel,
  assertSiteAccess,
} from "../middleware/access.middleware.js";

/**
 * Site routes.
 * Endpoints:
 *   GET    /api/v1/sites
 *   POST   /api/v1/sites
 *   GET    /api/v1/sites/:id
 *   PUT    /api/v1/sites/:id
 *   DELETE /api/v1/sites/:id
 *   GET    /api/v1/sites/:id/stats
 *
 * Authorization: ADMIN bypasses; others need panel 'site'
 * (READ to view, WORK to modify) within the assigned site.
 */
const router = Router();

// All routes require authentication + access context
router.use(protect, resolveAccess);

// Site CRUD
router.get("/", requirePanel("site", "READ"), getSites);
router.post("/", requirePanel("site", "WORK"), createSite);
router.get("/:id", assertSiteAccess("site", "READ"), getSiteById);
router.put("/:id", assertSiteAccess("site", "WORK"), updateSite);
router.delete("/:id", assertSiteAccess("site", "WORK"), deleteSite);

// Site statistics
router.get("/:id/stats", assertSiteAccess("site", "READ"), getSiteStats);

export default router;