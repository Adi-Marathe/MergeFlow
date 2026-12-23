import { ProcessingJob } from "../models/ProcessingJob.js";
import { Repository } from "../models/Repository.js";
import { RepositoryGraph } from "../models/RepositoryGraph.js";
import { Installation } from "../models/Installation.js";
import { PullRequest } from "../models/PullRequest.js";
import { Review } from "../models/Review.js";
import { User } from "../models/User.js";
import { WebhookDelivery } from "../models/WebhookDelivery.js";
import { buildRepositoryGraph } from "../services/graphBuilder.js";
import { getGitHubAppClient, getInstallationClient } from "../services/githubApp.js";
import { syncOpenPullRequests } from "../services/pullRequests.js";
import { Types } from "mongoose";

let polling = false;
let pullRequestPolling = false;
let webhookPolling = false;

async function enqueueGraphJob(repository: { _id: Types.ObjectId; githubId: number }): Promise<void> {
  const user = await User.findOne({ selectedRepositories: repository._id }).select("_id").lean();
  if (!user) return;
  const activeJob = await ProcessingJob.findOne({
    repositoryId: repository._id,
    type: "graph",
    status: { $in: ["queued", "running"] },
  }).select("_id").lean();
  if (activeJob) return;
  await ProcessingJob.create({ repositoryId: repository._id, userId: user._id, type: "graph", stage: "Queued after repository update" });
  await RepositoryGraph.findOneAndUpdate(
    { repositoryId: repository._id },
    { $set: { status: "queued", errorMessage: "" } },
    { upsert: true },
  );
}

async function enqueuePullRequestSync(repository: { _id: Types.ObjectId }): Promise<void> {
  const graph = await RepositoryGraph.findOne({ repositoryId: repository._id }).select("status").lean();
  if (graph?.status === "queued" || graph?.status === "building") return;
  const user = await User.findOne({ selectedRepositories: repository._id }).select("_id").lean();
  if (!user) return;
  const queuedJob = await ProcessingJob.findOne({ repositoryId: repository._id, type: "pull_requests", status: "queued" }).select("_id").lean();
  if (queuedJob) return;
  await ProcessingJob.create({ repositoryId: repository._id, userId: user._id, type: "pull_requests", stage: "Queued after GitHub update" });
}

async function removeRepositoryRecords(githubIds: number[], installationId?: number): Promise<void> {
  if (githubIds.length === 0) return;
  const repositories = await Repository.find({
    githubId: { $in: githubIds },
    ...(installationId === undefined ? {} : { installationId }),
  }).select("_id").lean();
  const repositoryIds = repositories.map((repository) => repository._id);
  if (repositoryIds.length === 0) return;

  await Promise.all([
    User.updateMany({ selectedRepositories: { $in: repositoryIds } }, { $pull: { selectedRepositories: { $in: repositoryIds } } }),
    PullRequest.deleteMany({ repositoryId: { $in: repositoryIds } }),
    Review.deleteMany({ repositoryId: { $in: repositoryIds } }),
    RepositoryGraph.deleteMany({ repositoryId: { $in: repositoryIds } }),
    ProcessingJob.deleteMany({ repositoryId: { $in: repositoryIds } }),
    Repository.deleteMany({ _id: { $in: repositoryIds } }),
  ]);
}

async function syncInstallationRepositories(installationId: number): Promise<void> {
  const installation = await Installation.findOne({ installationId, suspendedAt: null }).select("installationId").lean();
  if (!installation) return;
  const client = await getInstallationClient(installationId);
  const repositories = await client.paginate("GET /installation/repositories", { per_page: 100 });
  if (repositories.length > 0) {
    await Repository.bulkWrite(repositories.map((repository) => ({
      updateOne: {
        filter: { githubId: repository.id },
        update: {
          $set: {
            installationId,
            owner: repository.owner.login,
            name: repository.name,
            fullName: repository.full_name,
            description: repository.description ?? "",
            visibility: repository.private ? "private" : "public",
            defaultBranch: repository.default_branch,
            primaryLanguage: repository.language ?? "",
            lastFetchedAt: new Date(),
          },
        },
        upsert: true,
      },
    })));
  }
  const stale = await Repository.find({ installationId, githubId: { $nin: repositories.map((repository) => repository.id) } }).select("githubId").lean();
  await removeRepositoryRecords(stale.map((repository) => repository.githubId), installationId);
}

async function processWebhookDelivery(delivery: {
  event: string;
  action: string;
  installationId: number | null;
  repositoryId: number | null;
  branch: string;
  senderId: number | null;
  removedRepositoryIds: number[];
}): Promise<void> {
  if (delivery.event === "pull_request" || delivery.event === "pull_request_review") {
    if (delivery.repositoryId === null) return;
    const repository = await Repository.findOne({ githubId: delivery.repositoryId }).lean();
    if (repository) await enqueuePullRequestSync(repository);
    return;
  }

  if (delivery.event === "push") {
    if (delivery.repositoryId === null) return;
    const repository = await Repository.findOne({ githubId: delivery.repositoryId }).lean();
    if (repository && delivery.branch === `refs/heads/${repository.defaultBranch}`) await enqueueGraphJob(repository);
    return;
  }

  if (delivery.event === "installation" && delivery.installationId !== null) {
    const installationId = delivery.installationId;
    if (delivery.action === "deleted" || delivery.action === "suspend") {
      await Installation.updateOne({ installationId }, { $set: { suspendedAt: new Date() } });
      const repositories = await Repository.find({ installationId }).select("githubId").lean();
      await removeRepositoryRecords(repositories.map((repository) => repository.githubId), installationId);
      return;
    }

    if (["created", "unsuspend", "new_permissions_accepted"].includes(delivery.action)) {
      const { data } = await (await getGitHubAppClient()).apps.getInstallation({ installation_id: installationId });
      const account = data.account && "login" in data.account ? data.account.login :
        data.account && "slug" in data.account ? data.account.slug : "unknown";
      const accountType = data.account && "type" in data.account ? data.account.type : "Unknown";
      await Installation.findOneAndUpdate(
        { installationId },
        {
          $set: {
            accountLogin: account ?? "unknown",
            accountType: accountType ?? "Unknown",
            repositorySelection: data.repository_selection,
            suspendedAt: data.suspended_at ? new Date(data.suspended_at) : null,
          },
          $setOnInsert: { userIds: [] },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      await syncInstallationRepositories(installationId);
    }
    return;
  }

  if (delivery.event === "installation_repositories") {
    if (delivery.installationId !== null && delivery.removedRepositoryIds.length > 0) {
      await removeRepositoryRecords(delivery.removedRepositoryIds, delivery.installationId);
    }
    if (delivery.installationId !== null && delivery.action === "added") {
      await syncInstallationRepositories(delivery.installationId);
    }
    return;
  }

  if (delivery.event === "github_app_authorization" && delivery.action === "revoked" && delivery.senderId !== null) {
    const user = await User.findOneAndUpdate(
      { githubId: delivery.senderId },
      { $inc: { sessionVersion: 1 }, $set: { selectedRepositories: [] } },
      { new: true },
    ).select("_id").lean();
    if (user) await Installation.updateMany({ userIds: user._id }, { $pull: { userIds: user._id } });
  }
}

async function processNextGraphJob(): Promise<void> {
  if (polling) return;
  polling = true;
  let currentJobId: Types.ObjectId | undefined;
  let currentRepositoryId: Types.ObjectId | undefined;
  let graphWasSaved = false;

  try {
    const job = await ProcessingJob.findOneAndUpdate(
      { type: "graph", status: "queued" },
      { $set: { status: "running", stage: "Fetching repository", startedAt: new Date(), errorMessage: "" } },
      { new: true, sort: { createdAt: 1 } },
    );
    if (!job) return;
    currentJobId = job._id;
    currentRepositoryId = job.repositoryId;

    const repository = await Repository.findById(job.repositoryId).lean();
    if (!repository) throw new Error("The selected repository could not be found.");

    await RepositoryGraph.findOneAndUpdate(
      { repositoryId: repository._id },
      { $set: { status: "building", errorMessage: "", schemaVersion: 1 } },
      { upsert: true },
    );

    const graph = await buildRepositoryGraph(repository, async (stage, filesDiscovered, relationshipsFound) => {
      await ProcessingJob.updateOne({ _id: job._id }, { $set: { stage, filesDiscovered, relationshipsFound } });
    });

    const graphStatus = graph.warningCount === 0 ? "ready" : "partial";
    await RepositoryGraph.updateOne(
      { repositoryId: repository._id },
      {
        $set: {
          schemaVersion: 1,
          status: graphStatus,
          nodes: graph.nodes,
          edges: graph.edges,
          fileCount: graph.nodes.length,
          edgeCount: graph.edges.length,
          warningCount: graph.warningCount,
          errorMessage: "",
          generatedAt: new Date(),
        },
      },
    );
    graphWasSaved = true;
    await syncOpenPullRequests(repository, async (stage) => {
      await ProcessingJob.updateOne({ _id: job._id }, { $set: { stage } });
    });
    await ProcessingJob.updateOne(
      { _id: job._id },
      {
        $set: {
          status: "completed",
          stage: graphStatus === "ready" ? "Review queue ready" : "Review queue ready with graph warnings",
          filesDiscovered: graph.nodes.length,
          relationshipsFound: graph.edges.length,
          completedAt: new Date(),
        },
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Graph generation failed.";
    if (currentJobId) {
      await ProcessingJob.updateOne(
        { _id: currentJobId },
        { $set: { status: "failed", stage: "Graph generation failed", errorMessage: message, completedAt: new Date() } },
      );
    }
    if (currentRepositoryId && !graphWasSaved) {
      await RepositoryGraph.updateOne(
        { repositoryId: currentRepositoryId },
        { $set: { status: "failed", errorMessage: message } },
      );
    }
  } finally {
    polling = false;
  }
}

export function startGraphWorker(): void {
  const timer = setInterval(() => {
    void processNextGraphJob();
    void processNextPullRequestJob();
    void processNextWebhookDelivery();
  }, 1_000);
  timer.unref();
  void processNextGraphJob();
  void processNextPullRequestJob();
  void processNextWebhookDelivery();
}

async function processNextPullRequestJob(): Promise<void> {
  if (pullRequestPolling) return;
  pullRequestPolling = true;
  let jobId: Types.ObjectId | undefined;
  try {
    const job = await ProcessingJob.findOneAndUpdate(
      { type: "pull_requests", status: "queued" },
      { $set: { status: "running", stage: "Fetching open pull requests", startedAt: new Date(), errorMessage: "" } },
      { new: true, sort: { createdAt: 1 } },
    );
    if (!job) return;
    jobId = job._id;
    const repository = await Repository.findById(job.repositoryId).lean();
    if (!repository) throw new Error("The selected repository could not be found.");
    await syncOpenPullRequests(repository, async (stage) => {
      await ProcessingJob.updateOne({ _id: job._id }, { $set: { stage } });
    });
    await ProcessingJob.updateOne({ _id: job._id }, { $set: { status: "completed", stage: "Review queue updated", completedAt: new Date() } });
  } catch {
    if (jobId) await ProcessingJob.updateOne({ _id: jobId }, { $set: { status: "failed", stage: "Pull request sync failed", errorMessage: "GitHub pull requests could not be synchronized.", completedAt: new Date() } });
  } finally {
    pullRequestPolling = false;
  }
}

async function processNextWebhookDelivery(): Promise<void> {
  if (webhookPolling) return;
  webhookPolling = true;
  let deliveryId: Types.ObjectId | undefined;
  try {
    const now = new Date();
    const abandonedBefore = new Date(now.getTime() - 120_000);
    const delivery = await WebhookDelivery.findOneAndUpdate(
      {
        $or: [
          { status: "queued", availableAt: { $lte: now } },
          { status: "processing", updatedAt: { $lt: abandonedBefore } },
        ],
      },
      { $set: { status: "processing", errorMessage: "" }, $inc: { attempts: 1 } },
      { new: true, sort: { createdAt: 1 } },
    );
    if (!delivery) return;
    deliveryId = delivery._id;
    await processWebhookDelivery({
      event: delivery.event,
      action: delivery.action,
      installationId: delivery.installationId ?? null,
      repositoryId: delivery.repositoryId ?? null,
      branch: delivery.branch ?? "",
      senderId: delivery.senderId ?? null,
      removedRepositoryIds: delivery.removedRepositoryIds ?? [],
    });
    await WebhookDelivery.updateOne({ _id: delivery._id }, { $set: { status: "completed", processedAt: new Date(), errorMessage: "" } });
  } catch (error) {
    if (deliveryId) {
      const delivery = await WebhookDelivery.findById(deliveryId).select("attempts").lean();
      const attempts = delivery?.attempts ?? 3;
      const failed = attempts >= 3;
      await WebhookDelivery.updateOne(
        { _id: deliveryId },
        {
          $set: {
            status: failed ? "failed" : "queued",
            availableAt: new Date(Date.now() + attempts * 15_000),
            errorMessage: failed ? (error instanceof Error ? error.message : "Webhook processing failed.") : "",
            ...(failed ? { processedAt: new Date() } : {}),
          },
        },
      );
    }
  } finally {
    webhookPolling = false;
  }
}
