import { createHash } from "node:crypto";
import {
  canonicalApprovalPlan,
  digestOf,
  type ApprovalPlan,
  type Digest,
} from "@openceo/domain";

/**
 * Hashes the domain's canonical plan at the application edge. The domain owns
 * field selection and ordering; this adapter owns the cryptographic primitive.
 */
export function approvalPlanFingerprint(plan: ApprovalPlan): Digest {
  const hex = createHash("sha256")
    .update(canonicalApprovalPlan(plan), "utf8")
    .digest("hex");
  return digestOf("sha256", hex);
}
