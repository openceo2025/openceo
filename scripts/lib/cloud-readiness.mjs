/** Review a proposed hosted pilot. This never starts a server or grants authority. */
export function reviewCloudPilot(plan) {
  if (!plan || plan.schemaVersion !== 1)
    throw new Error("Unsupported pilot plan");
  if (plan.mode !== "invitation-drafts")
    throw new Error("Unsupported pilot mode");
  if (
    !Array.isArray(plan.tenants) ||
    plan.tenants.length < 2 ||
    plan.tenants.some(
      (id) => typeof id !== "string" || !/^[a-z][a-z0-9-]{1,39}$/u.test(id),
    ) ||
    new Set(plan.tenants).size !== plan.tenants.length
  )
    throw new Error("At least two distinct synthetic tenants are required");
  if (plan.credentials !== "per-tenant-api" || plan.desktop !== "disabled") {
    throw new Error(
      "The hosted pilot cannot share the owner's CLI login or desktop",
    );
  }
  if (plan.publication !== "disabled" || plan.billing !== "disabled") {
    throw new Error("Publication and billing require their own reviewed plan");
  }
  if (!Array.isArray(plan.evidence))
    throw new Error("Evidence must be an array");
  const requirements = [
    "membership-isolation",
    "artifact-isolation",
    "secret-isolation",
    "durable-resume",
    "duplicate-delivery",
    "budget-stop",
    "cancel-late-result",
    "backup-restore",
    "provider-contract",
    "data-policy",
  ];
  const evidence = new Map();
  for (const item of plan.evidence) {
    if (
      !item ||
      !requirements.includes(item.check) ||
      evidence.has(item.check)
    ) {
      throw new Error("Unknown or duplicate evidence check");
    }
    if (
      !["passed", "failed", "unverified"].includes(item.result) ||
      typeof item.source !== "string" ||
      !item.source.trim() ||
      !/^[0-9a-f]{40}$/u.test(item.commit ?? "") ||
      !/^\d{4}-\d{2}-\d{2}T.*Z$/u.test(item.at ?? "") ||
      !Number.isFinite(Date.parse(item.at))
    )
      throw new Error(
        "Evidence needs a result, source, exact commit and UTC time",
      );
    evidence.set(item.check, item);
  }
  if (!/^[0-9a-f]{40}$/u.test(plan.sourceCommit ?? "")) {
    throw new Error("An exact source commit is required");
  }
  const missing = requirements.filter((check) => {
    const item = evidence.get(check);
    return (
      !item || item.result !== "passed" || item.commit !== plan.sourceCommit
    );
  });
  const decisions = [
    "vps",
    "domain",
    "provider",
    "monthlyBudget",
    "ownerRequest",
  ].filter(
    (key) =>
      plan.decisions?.[key] === null ||
      plan.decisions?.[key] === undefined ||
      plan.decisions?.[key] === "",
  );
  return {
    schemaVersion: 1,
    mode: plan.mode,
    sourceCommit: plan.sourceCommit,
    tenants: plan.tenants,
    missingEvidence: missing,
    missingDecisions: decisions,
    reviewComplete: missing.length === 0 && decisions.length === 0,
    // A plan is not a deployment, a payment or permission to perform either.
    deployed: false,
    charged: false,
    next:
      missing.length || decisions.length
        ? "prepare-and-review"
        : "owner-release-review",
  };
}
