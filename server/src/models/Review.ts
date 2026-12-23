import { model, Schema, Types } from "mongoose";

const reviewSchema = new Schema(
  {
    repositoryId: { type: Types.ObjectId, ref: "Repository", required: true, index: true },
    pullRequestNumber: { type: Number, required: true },
    githubId: { type: Number, required: true },
    reviewer: { type: String, default: "unknown" },
    state: { type: String, required: true },
    submittedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

reviewSchema.index({ repositoryId: 1, githubId: 1 }, { unique: true });
reviewSchema.index({ repositoryId: 1, pullRequestNumber: 1, submittedAt: -1 });

export const Review = model("Review", reviewSchema);
