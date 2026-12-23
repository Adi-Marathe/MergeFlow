import type { Octokit } from "@octokit/rest";
import type { Types } from "mongoose";
import { PullRequest } from "../models/PullRequest.js";
import { Review } from "../models/Review.js";
import { RepositoryGraph } from "../models/RepositoryGraph.js";
import { getInstallationClient } from "./githubApp.js";

type RepositoryInfo = {
  _id: Types.ObjectId;
  owner: string;
  name: string;
  installationId: number;
};

type GraphSnapshot = {
  status: string;
  nodes: Array<{ path: string; pageRank: number }>;
  edges: Array<{ source: string; target: string }>;
};

type OpenPullRequest = {
  id: number;
  number: number;
  title: string;
  body: string | null;
  user: { login: string } | null;
  author_association: string;
  html_url: string;
  head: { ref: string };
  base: { ref: string };
  created_at: string;
  updated_at: string;
  draft?: boolean;
  additions: number;
  deletions: number;
  changed_files: number;
  requested_reviewers?: Array<{ login: string }>;
  latestReviewState?: string;
};

type PullRequestReview = {
  id: number;
  state: string;
  user: { login: string } | null;
  submitted_at: string | null;
};

async function mapWithConcurrency<T, R>(items: T[], limit: number, map: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await map(items[index]);
    }
  }));
  return results;
}

function affectedByChangedFiles(changedFiles: string[], edges: Array<{ source: string; target: string }>, depthLimit = 2): string[] {
  const importers = new Map<string, string[]>();
  for (const edge of edges) importers.set(edge.target, [...(importers.get(edge.target) ?? []), edge.source]);
  const visited = new Set(changedFiles);
  let frontier = [...changedFiles];
  for (let depth = 0; depth < depthLimit; depth += 1) {
    const next: string[] = [];
    for (const changed of frontier) {
      for (const importer of importers.get(changed) ?? []) {
        if (!visited.has(importer)) {
          visited.add(importer);
          next.push(importer);
        }
      }
    }
    frontier = next;
  }
  return [...visited].filter((path) => !changedFiles.includes(path));
}

async function readChangedFiles(client: Octokit, owner: string, repo: string, number: number): Promise<string[]> {
  const files = await client.paginate("GET /repos/{owner}/{repo}/pulls/{pull_number}/files", {
    owner, repo, pull_number: number, per_page: 100,
  });
  return files.map((file) => file.filename);
}

async function readReviews(client: Octokit, owner: string, repo: string, number: number): Promise<PullRequestReview[]> {
  return await client.paginate("GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews", {
    owner, repo, pull_number: number, per_page: 100,
  }) as unknown as PullRequestReview[];
}

function scorePullRequest(pr: OpenPullRequest, changedFiles: string[], graph: GraphSnapshot | null): {
  group: "needs_you" | "waiting_on_author" | "stale" | "draft";
  score: number;
  reasons: string[];
  affectedFiles: string[];
  dependentCount: number;
  graphImpactComplete: boolean;
} {
  const edges = graph?.edges ?? [];
  const affectedFiles = affectedByChangedFiles(changedFiles, edges);
  const graphImpactComplete = pr.changed_files < 3_000 && changedFiles.length === pr.changed_files && graph?.status === "ready";
  const nodeByPath = new Map((graph?.nodes ?? []).map((node) => [node.path, node]));
  const dependentCount = affectedFiles.length;
  const blastRadius = affectedFiles.reduce((total, path) => total + 1 + Math.round((nodeByPath.get(path)?.pageRank ?? 0) * 100), 0);
  const protectedFiles = changedFiles.filter((path) => /(^|\/)(auth|security|\.github\/workflows|payments)(\/|$)/i.test(path));
  const waitingDays = Math.max(0, (Date.now() - Date.parse(pr.updated_at)) / 86_400_000);
  let score = 10 + Math.min(blastRadius, 35) + Math.min(waitingDays, 21);
  const reasons: string[] = [];

  if (dependentCount > 0) reasons.push(`${dependentCount} dependent ${dependentCount === 1 ? "file imports" : "files import"} changed files.`);
  if (protectedFiles.length > 0) {
    score += 20;
    reasons.push(`Touches protected path ${protectedFiles[0]}.`);
  }
  if (["FIRST_TIMER", "FIRST_TIME_CONTRIBUTOR"].includes(pr.author_association)) {
    score += 8;
    reasons.push("First-time contributor.");
  }
  const changeSize = pr.additions + pr.deletions;
  if (changeSize > 1_000) {
    score -= 12;
    reasons.push("Large change set needs a broader review.");
  } else if (changeSize <= 50) {
    score += 3;
    reasons.push("Small change set.");
  }
  if (graphImpactComplete && dependentCount > 0) reasons.unshift(`Affects ${dependentCount} dependent files in the repository graph.`);
  if (!graphImpactComplete && pr.changed_files >= 3_000) reasons.unshift("GitHub's changed-file limit was reached; graph impact is incomplete.");
  if (reasons.length === 0) reasons.push("No graph dependents or protected paths were found.");

  const group = pr.draft
    ? "draft"
    : pr.latestReviewState === "CHANGES_REQUESTED"
      ? "waiting_on_author"
      : waitingDays >= 14
        ? "stale"
        : "needs_you";

  return { group, score: Math.max(0, Math.round(score)), reasons: [...new Set(reasons)], affectedFiles, dependentCount, graphImpactComplete };
}

export async function syncOpenPullRequests(repository: RepositoryInfo, onProgress?: (stage: string) => Promise<void>): Promise<void> {
  const client = await getInstallationClient(repository.installationId);
  await onProgress?.("Fetching open pull requests");
  const pullRequests = await client.paginate("GET /repos/{owner}/{repo}/pulls", {
    owner: repository.owner, repo: repository.name, state: "open", per_page: 100,
  }) as unknown as OpenPullRequest[];
  const storedGraph = await RepositoryGraph.findOne({ repositoryId: repository._id }).lean();
  const graph: GraphSnapshot | null = storedGraph ? {
    status: storedGraph.status,
    nodes: storedGraph.nodes.map((node) => ({ path: node.path, pageRank: node.pageRank })),
    edges: storedGraph.edges.map((edge) => ({ source: edge.source, target: edge.target })),
  } : null;
  const analyzed = await mapWithConcurrency(pullRequests, 4, async (pr) => {
    let changedFiles: string[] = [];
    try {
      changedFiles = await readChangedFiles(client, repository.owner, repository.name, pr.number);
    } catch {
      // Keep the known count and mark the graph impact incomplete below.
    }
    let reviews: PullRequestReview[] | null = null;
    try {
      reviews = await readReviews(client, repository.owner, repository.name, pr.number);
    } catch {
      // Review history can be unavailable for older or restricted pull requests.
    }
    const latestReviewState = reviews?.at(-1)?.state ?? "";
    return { pr, changedFiles, latestReviewState, reviews };
  });
  const pullRequestsByFile = new Map<string, number[]>();
  for (const item of analyzed) {
    for (const path of item.changedFiles) pullRequestsByFile.set(path, [...(pullRequestsByFile.get(path) ?? []), item.pr.number]);
  }

  for (let index = 0; index < analyzed.length; index += 1) {
    const { pr, changedFiles, latestReviewState, reviews } = analyzed[index];
    await onProgress?.(`Analyzing pull request ${index + 1} of ${analyzed.length}`);
    const scored = scorePullRequest({ ...pr, latestReviewState }, changedFiles, graph);
    const overlapNumbers = [...new Set(changedFiles.flatMap((path) => pullRequestsByFile.get(path) ?? []).filter((number) => number !== pr.number))];
    await PullRequest.findOneAndUpdate(
      { repositoryId: repository._id, number: pr.number },
      {
        $set: {
          githubId: pr.id,
          title: pr.title,
          body: pr.body ?? "",
          author: pr.user?.login ?? "unknown",
          authorAssociation: pr.author_association,
          htmlUrl: pr.html_url,
          headBranch: pr.head.ref,
          baseBranch: pr.base.ref,
          createdAtGitHub: new Date(pr.created_at),
          updatedAtGitHub: new Date(pr.updated_at),
          draft: Boolean(pr.draft),
          changedFiles: changedFiles.slice(0, 3_000),
          changedFileCount: pr.changed_files,
          additions: pr.additions,
          deletions: pr.deletions,
          latestReviewState,
          requestedReviewers: (pr.requested_reviewers ?? []).map((reviewer) => reviewer.login),
          group: scored.group,
          score: scored.score,
          reasons: scored.reasons,
          affectedFiles: scored.affectedFiles.slice(0, 500),
          dependentCount: scored.dependentCount,
          overlapNumbers,
          graphImpactComplete: scored.graphImpactComplete && changedFiles.length === pr.changed_files,
          lastSyncedAt: new Date(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    if (reviews !== null) {
      if (reviews.length > 0) {
        await Review.bulkWrite(reviews.map((review) => ({
          updateOne: {
            filter: { repositoryId: repository._id, githubId: review.id },
            update: {
              $set: {
                pullRequestNumber: pr.number,
                reviewer: review.user?.login ?? "unknown",
                state: review.state,
                submittedAt: review.submitted_at ? new Date(review.submitted_at) : null,
              },
            },
            upsert: true,
          },
        })));
      }
      await Review.deleteMany({
        repositoryId: repository._id,
        pullRequestNumber: pr.number,
        githubId: { $nin: reviews.map((review) => review.id) },
      });
    }
  }

  const openNumbers = pullRequests.map((pr) => pr.number);
  await Promise.all([
    PullRequest.deleteMany({ repositoryId: repository._id, number: { $nin: openNumbers } }),
    Review.deleteMany({ repositoryId: repository._id, pullRequestNumber: { $nin: openNumbers } }),
  ]);
}
