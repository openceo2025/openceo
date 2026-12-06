import type { CompanyId, ProjectId } from "@openceo/domain";

/** Every company-owned query carries its tenant boundary explicitly. */
export interface CompanyScope {
  readonly companyId: CompanyId;
}

/** Membership queries require the exact tenant and authenticated actor. */
export interface MembershipScope extends CompanyScope {
  readonly actorId: string;
}

/** Project-owned queries carry both the tenant and project boundaries. */
export interface ProjectScope extends CompanyScope {
  readonly projectId: ProjectId;
}

export function companyScope(companyId: CompanyId): CompanyScope {
  return Object.freeze({ companyId });
}

export function membershipScope(
  companyId: CompanyId,
  actorId: string,
): MembershipScope {
  return Object.freeze({ companyId, actorId });
}

export function projectScope(
  companyId: CompanyId,
  projectId: ProjectId,
): ProjectScope {
  return Object.freeze({ companyId, projectId });
}
