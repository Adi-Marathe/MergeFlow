import { Router } from "express";
import { getGraphJob, getRepositoryGraph, listPullRequests, listRepositories, refreshRepositoryGraph, saveRepositorySelection } from "../controllers/repositories.js";
import { requireSession } from "../middleware/session.js";

const router = Router();
router.use(requireSession);
router.get("/", listRepositories);
router.put("/selection", saveRepositorySelection);
router.get("/jobs/:jobId", getGraphJob);
router.post("/:repositoryId/refresh", refreshRepositoryGraph);
router.get("/:repositoryId/pull-requests", listPullRequests);
router.get("/:repositoryId/graph", getRepositoryGraph);

export default router;
