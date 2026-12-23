import { model, Schema } from "mongoose";

const repositorySchema = new Schema(
  {
    githubId: { type: Number, required: true, unique: true, index: true },
    installationId: { type: Number, required: true, index: true },
    owner: { type: String, required: true, trim: true },
    name: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, trim: true, index: true },
    description: { type: String, default: "" },
    visibility: { type: String, enum: ["public", "private"], required: true },
    defaultBranch: { type: String, default: "" },
    primaryLanguage: { type: String, default: "" },
    openPullRequestCount: { type: Number, default: null },
    lastFetchedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const Repository = model("Repository", repositorySchema);
