import type { Request, Response } from "express";
import { Installation } from "../models/Installation.js";
import { Repository } from "../models/Repository.js";
import { ProcessingJob } from "../models/ProcessingJob.js";
import { RepositoryGraph } from "../models/RepositoryGraph.js";
import { PullRequest } from "../models/PullRequest.js";
import { User } from "../models/User.js";
import { getInstallationClient } from "../services/githubApp.js";

type GitHubRepository = {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  description: string | null;
  default_branch: string;
  language: string | null;
  owner: { login: string };
};

async function getOpenPullRequestCount(
  client: Awaited<ReturnType<typeof getInstallationClient>>,
  owner: string,
  repo: string,
): Promise<number | null> {
  try {
    const { data, headers } = await client.pulls.list({ owner, repo, state: "open", per_page: 1 });
    if (data.length === 0) return 0;
    const lastPage = headers.link?.match(/<[^>]*[?&]page=(\d+)[^>]*>\s*;\s*rel="last"/);
    return lastPage ? Number(lastPage[1]) : 1;
  } catch {
    return null;
  }
}

async function mapWithConcurrency<T, R>(items: T[], limit: number, map: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await map(items[index]);
    }
  }));
  return results;
}

export async function listRepositories(request: Request, response: Response): Promise<void> {
  const user = await User.findById(request.userId).select("selectedRepositories").lean();
  if (!user) {
    response.status(401).json({ error: "Account not found. Sign in again." });
    return;
  }

  const installations = await Installation.find({ userIds: user._id, suspendedAt: null }).lean();
  if (installations.length === 0) {
    response.status(409).json({
      error: "Install the MergeFlow GitHub App to choose repositories.",
      installPath: "/api/auth/install",
    });
    return;
  }

  const selectedIds = new Set(user.selectedRepositories.map((id) => String(id)));
  const allRepositories: Array<GitHubRepository & { installationId: number; openPullRequestCount: number | null }> = [];

  for (const installation of installations) {
    const client = await getInstallationClient(installation.installationId);
    const repositories = await client.paginate("GET /installation/repositories", { per_page: 100 });
    const mapped = await mapWithConcurrency(repositories, 6, async (repo) => ({
      id: repo.id,
      name: repo.name,
      full_name: repo.full_name,
      private: repo.private,
      description: repo.description,
      default_branch: repo.default_branch,
      language: repo.language,
      owner: { login: repo.owner.login },
      installationId: installation.installationId,
      openPullRequestCount: await getOpenPullRequestCount(client, repo.owner.login, repo.name),
    }));
    allRepositories.push(...mapped);
  }

  if (allRepositories.length > 0) {
    await Repository.bulkWrite(allRepositories.map((repo) => ({
      updateOne: {
        filter: { githubId: repo.id },
        update: {
          $set: {
            installationId: repo.installationId,
            owner: repo.owner.login,
            name: repo.name,
            fullName: repo.full_name,
            description: repo.description ?? "",
            visibility: repo.private ? "private" : "public",
            defaultBranch: repo.default_branch,
            primaryLanguage: repo.language ?? "",
            ...(repo.openPullRequestCount === null ? {} : { openPullRequestCount: repo.openPullRequestCount }),
            lastFetchedAt: new Date(),
          },
        },
        upsert: true,
      },
    })));
  }

  const stored = await Repository.find({ githubId: { $in: allRepositories.map((repo) => repo.id) } }).lean();
  const storedByGitHubId = new Map(stored.map((repo) => [repo.githubId, repo]));
  response.json({ repositories: allRepositories.map((repo) => ({
    id: repo.id,
    owner: repo.owner.login,
    name: repo.name,
    fullName: repo.full_name,
    description: repo.description ?? "",
    visibility: repo.private ? "private" : "public",
    defaultBranch: repo.default_branch,
    primaryLanguage: repo.language,
    openPullRequestCount: repo.openPullRequestCount,
    selected: selectedIds.has(String(storedByGitHubId.get(repo.id)?._id)),
  })) });
}

export async function saveRepositorySelection(request: Request, response: Response): Promise<void> {
  const body = request.body as { repositoryIds?: unknown };
  if (!Array.isArray(body.repositoryIds) || body.repositoryIds.length === 0 ||
      body.repositoryIds.length > 100 || !body.repositoryIds.every((id) => Number.isSafeInteger(id) && id > 0)) {
    response.status(400).json({ error: "Choose between 1 and 100 repositories." });
    return;
  }

  const installations = await Installation.find({ userIds: request.userId, suspendedAt: null }).select("installationId").lean();
  const accessible = await Repository.find({
    githubId: { $in: body.repositoryIds },
    installationId: { $in: installations.map((item) => item.installationId) },
  }).select("_id githubId fullName").lean();

  if (accessible.length !== body.repositoryIds.length) {
    response.status(403).json({ error: "One or more repositories are no longer accessible through this installation." });
    return;
  }

  await User.updateOne({ _id: request.userId }, { $set: { selectedRepositories: accessible.map((repo) => repo._id) } });
  const jobs = await Promise.all(accessible.map(async (repo) => {
    const graph = await RepositoryGraph.findOne({ repositoryId: repo._id }).select("status fileCount").lean();
    if (graph?.status === "ready" && (graph.fileCount ?? 0) > 0) return null;
    const existingJob = await ProcessingJob.findOne({
      repositoryId: repo._id,
      type: "graph",
      status: { $in: ["queued", "running"] },
    }).select("_id").lean();
    if (existingJob) return String(existingJob._id);

    const job = await ProcessingJob.create({ repositoryId: repo._id, userId: request.userId, type: "graph" });
    await RepositoryGraph.findOneAndUpdate(
      { repositoryId: repo._id },
      { $set: { status: "queued", errorMessage: "" } },
      { upsert: true },
    );
    return String(job._id);
  }));
  const jobIds = jobs.filter((jobId): jobId is string => jobId !== null);
  response.json({
    selectedRepositories: accessible.map((repo) => ({ id: repo.githubId, fullName: repo.fullName })),
    jobs: jobIds,
    nextPath: jobIds.length ? "/building" : "/dashboard",
  });
}

export async function refreshRepositoryGraph(request: Request, response: Response): Promise<void> {
  const githubId = Number(request.params.repositoryId);
  if (!Number.isSafeInteger(githubId) || githubId <= 0) {
    response.status(400).json({ error: "Repository id is invalid." });
    return;
  }

  const user = await User.findById(request.userId).select("selectedRepositories").lean();
  const repository = await Repository.findOne({ githubId, _id: { $in: user?.selectedRepositories ?? [] } })
    .select("_id")
    .lean();
  if (!repository) {
    response.status(404).json({ error: "Repository is not selected for this account." });
    return;
  }

  const activeJob = await ProcessingJob.findOne({
    repositoryId: repository._id,
    type: "graph",
    status: { $in: ["queued", "running"] },
  }).select("_id").lean();
  const job = activeJob ?? await ProcessingJob.create({
    repositoryId: repository._id,
    userId: request.userId,
    type: "graph",
    stage: "Queued for graph refresh",
  });

  await RepositoryGraph.findOneAndUpdate(
    { repositoryId: repository._id },
    { $set: { status: activeJob ? "building" : "queued", errorMessage: "" } },
    { upsert: true },
  );
  response.status(202).json({ jobId: String(job._id) });
}

export async function getGraphJob(request: Request, response: Response): Promise<void> {
  const job = await ProcessingJob.findOne({ _id: request.params.jobId, userId: request.userId })
    .select("status stage filesDiscovered relationshipsFound errorMessage repositoryId updatedAt")
    .lean();
  if (!job) {
    response.status(404).json({ error: "Graph job not found." });
    return;
  }
  response.json({ job });
}

export async function getRepositoryGraph(request: Request, response: Response): Promise<void> {
  const githubId = Number(request.params.repositoryId);
  if (!Number.isSafeInteger(githubId) || githubId <= 0) {
    response.status(400).json({ error: "Repository id is invalid." });
    return;
  }

  const user = await User.findById(request.userId).select("selectedRepositories").lean();
  const repository = await Repository.findOne({ githubId, _id: { $in: user?.selectedRepositories ?? [] } }).lean();
  if (!repository) {
    response.status(404).json({ error: "Repository is not selected for this account." });
    return;
  }

  const graph = await RepositoryGraph.findOne({ repositoryId: repository._id }).lean();
  if (!graph) {
    response.status(404).json({ error: "No graph has been generated for this repository." });
    return;
  }

  const limit = Math.min(Math.max(Number(request.query.limit) || 300, 50), 500);
  const nodes = [...graph.nodes].sort((a, b) => b.pageRank - a.pageRank).slice(0, limit);
  const visible = new Set(nodes.map((node) => node.path));
  const edges = graph.edges.filter((edge) => visible.has(edge.source) && visible.has(edge.target)).slice(0, 1_000);
  response.json({
    repository: { id: repository.githubId, fullName: repository.fullName },
    graph: {
      status: graph.status,
      schemaVersion: graph.schemaVersion,
      generatedAt: graph.generatedAt,
      fileCount: graph.fileCount,
      edgeCount: graph.edgeCount,
      warningCount: graph.warningCount,
      errorMessage: graph.errorMessage,
      truncated: nodes.length < graph.nodes.length || edges.length < graph.edges.filter((edge) => visible.has(edge.source) && visible.has(edge.target)).length,
      nodes,
      edges,
    },
  });
}

export async function listPullRequests(request: Request, response: Response): Promise<void> {
  const githubId = Number(request.params.repositoryId);
  if (!Number.isSafeInteger(githubId) || githubId <= 0) {
    response.status(400).json({ error: "Repository id is invalid." });
    return;
  }

  const user = await User.findById(request.userId).select("selectedRepositories").lean();
  const repository = await Repository.findOne({ githubId, _id: { $in: user?.selectedRepositories ?? [] } })
    .select("githubId fullName owner name defaultBranch")
    .lean();
  if (!repository) {
    response.status(404).json({ error: "Repository is not selected for this account." });
    return;
  }

  const group = typeof request.query.group === "string" ? request.query.group : undefined;
  const allowedGroups = new Set(["needs_you", "waiting_on_author", "stale", "draft"]);
  if (group && group !== "all" && !allowedGroups.has(group)) {
    response.status(400).json({ error: "Pull request group is invalid." });
    return;
  }
  const filter = {
    repositoryId: repository._id,
    ...(group && group !== "all" ? { group: group as "needs_you" | "waiting_on_author" | "stale" | "draft" } : {}),
  };
  const [pullRequests, total, graph, needsYou, waitingOnAuthor, stale, draft] = await Promise.all([
    PullRequest.find(filter).sort({ score: -1, createdAtGitHub: 1 }).limit(200).lean(),
    PullRequest.countDocuments({ repositoryId: repository._id }),
    RepositoryGraph.findOne({ repositoryId: repository._id }).select("status generatedAt fileCount edgeCount warningCount").lean(),
    PullRequest.countDocuments({ repositoryId: repository._id, group: "needs_you" }),
    PullRequest.countDocuments({ repositoryId: repository._id, group: "waiting_on_author" }),
    PullRequest.countDocuments({ repositoryId: repository._id, group: "stale" }),
    PullRequest.countDocuments({ repositoryId: repository._id, group: "draft" }),
  ]);

  response.json({
    repository,
    total,
    counts: { needsYou, waitingOnAuthor, stale, draft },
    graph,
    pullRequests: pullRequests.map((pr) => ({
      id: pr.githubId,
      number: pr.number,
      title: pr.title,
      body: pr.body,
      author: pr.author,
      authorAssociation: pr.authorAssociation,
      url: pr.htmlUrl,
      headBranch: pr.headBranch,
      baseBranch: pr.baseBranch,
      createdAt: pr.createdAtGitHub,
      updatedAt: pr.updatedAtGitHub,
      draft: pr.draft,
      changedFiles: pr.changedFiles,
      changedFileCount: pr.changedFileCount,
      additions: pr.additions,
      deletions: pr.deletions,
      latestReviewState: pr.latestReviewState,
      group: pr.group,
      score: pr.score,
      reasons: pr.reasons,
      affectedFiles: pr.affectedFiles,
      dependentCount: pr.dependentCount,
      overlapNumbers: pr.overlapNumbers,
      graphImpactComplete: pr.graphImpactComplete,
    })),
  });
}
