import { model, Schema, Types } from "mongoose";

const userSchema = new Schema(
  {
    githubId: { type: Number, required: true, unique: true, index: true },
    login: { type: String, required: true, trim: true },
    name: { type: String, default: "" },
    avatarUrl: { type: String, default: "" },
    selectedRepositories: { type: [{ type: Types.ObjectId, ref: "Repository" }], default: [] },
    sessionVersion: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const User = model("User", userSchema);
