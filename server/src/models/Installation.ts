import { model, Schema, Types } from "mongoose";

const installationSchema = new Schema(
  {
    installationId: { type: Number, required: true, unique: true, index: true },
    userIds: { type: [{ type: Types.ObjectId, ref: "User" }], default: [], index: true },
    accountLogin: { type: String, required: true, trim: true },
    accountType: { type: String, required: true },
    repositorySelection: { type: String, enum: ["all", "selected"], required: true },
    suspendedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const Installation = model("Installation", installationSchema);
