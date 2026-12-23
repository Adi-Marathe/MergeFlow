import { model, Schema, Types } from "mongoose";

const pullRequestSchema = new Schema(
  {
    repositoryId: { type: Types.ObjectId, ref: "Repository", required: true, index: true },
    githubId: { type: Number, required: true },
    number: { type: Number, required: true },
    title: { type: String, required: true },
    body: { type: String, default: "" },
    author: { type: String, required: true },
    authorAssociation: { type: String, default: "" },
    htmlUrl: { type: String, required: true },
    headBranch: { type: String, default: "" },
    baseBranch: { type: String, default: "" },
    createdAtGitHub: { type: Date, required: true },
    updatedAtGitHub: { type: Date, required: true },
    draft: { type: Boolean, default: false },
    changedFiles: { type: [String], default: [] },
    changedFileCount: { type: Number, default: 0 },
    additions: { type: Number, default: 0 },
    deletions: { type: Number, default: 0 },
    latestReviewState: { type: String, default: "" },
    requestedReviewers: { type: [String], default: [] },
    group: { type: String, enum: ["needs_you", "waiting_on_author", "stale", "draft"], required: true },
    score: { type: Number, required: true },
    reasons: { type: [String], default: [] },
    affectedFiles: { type: [String], default: [] },
    dependentCount: { type: Number, default: 0 },
    overlapNumbers: { type: [Number], default: [] },
    graphImpactComplete: { type: Boolean, default: true },
    lastSyncedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

pullRequestSchema.index({ repositoryId: 1, number: 1 }, { unique: true });
pullRequestSchema.index({ repositoryId: 1, group: 1, score: -1 });

export const PullRequest = model("PullRequest", pullRequestSchema);
