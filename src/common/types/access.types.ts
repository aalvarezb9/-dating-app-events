/**
 * What a branch manager may do. The owner of the business may do everything in every branch; a manager only what the owner granted, and only in the branches of the grant.
 * The grants live in business-owner (`bo_branch_managers`) and schedule keeps a copy by events; the token only says "this person is a manager of this business".
 */
export enum BranchPermission {
  AGENDA_VIEW = 'agenda.view',
  AGENDA_EDIT = 'agenda.edit',
  PAYMENTS_MANAGE = 'payments.manage',
  /** The phone and the email of the customers: a different grant from seeing the agenda */
  CUSTOMERS_CONTACT = 'customers.contact',
  REPORTS_VIEW = 'reports.view',
  REVIEWS_VIEW = 'reviews.view',
  REVIEWS_RESPOND = 'reviews.respond',
  ROTATION_EDIT = 'rotation.edit',
  BRANCH_SETTINGS = 'branch.settings',
}

export const BRANCH_PERMISSIONS: readonly BranchPermission[] = Object.values(BranchPermission);

/** Ready-made sets the owner picks from; the default when only the email is given is `manager` ("the basics to run the branch") */
export const BRANCH_PERMISSION_PRESETS: Readonly<Record<'viewer' | 'reception' | 'manager', readonly BranchPermission[]>> = {
  viewer: [BranchPermission.AGENDA_VIEW, BranchPermission.REVIEWS_VIEW],
  reception: [BranchPermission.AGENDA_VIEW, BranchPermission.AGENDA_EDIT, BranchPermission.PAYMENTS_MANAGE, BranchPermission.CUSTOMERS_CONTACT],
  manager: [
    BranchPermission.AGENDA_VIEW,
    BranchPermission.AGENDA_EDIT,
    BranchPermission.PAYMENTS_MANAGE,
    BranchPermission.CUSTOMERS_CONTACT,
    BranchPermission.REPORTS_VIEW,
    BranchPermission.REVIEWS_VIEW,
    BranchPermission.REVIEWS_RESPOND,
  ],
};

export const DEFAULT_MANAGER_PERMISSIONS: readonly BranchPermission[] = BRANCH_PERMISSION_PRESETS.manager;

/** One branch a manager runs and what they may do there */
export interface ManagerGrant {
  readonly branchId: string;
  readonly permissions: readonly BranchPermission[];
}

/** Where the person acts in this request: `unrestricted` for the owner, the branches of the grants (for the permission the route asks) for a manager */
export interface AccessScope {
  readonly unrestricted: boolean;
  /** `null` when unrestricted */
  readonly branchIds: readonly string[] | null;
  /** Every grant of the manager (all their permissions), to ask about another permission (e.g. `customers.contact`) */
  readonly grants: readonly ManagerGrant[];
}

export const UNRESTRICTED_SCOPE: AccessScope = { unrestricted: true, branchIds: null, grants: [] };

/** Whether the scope reaches the branch */
export function scopeAllows(scope: AccessScope, branchId: string): boolean {
  return scope.unrestricted || (scope.branchIds ?? []).includes(branchId);
}

/** Whether the person holds the permission in the branch (the owner holds all of them everywhere) */
export function scopeHolds(scope: AccessScope, permission: BranchPermission, branchId: string): boolean {
  return scope.unrestricted || scope.grants.some((grant) => grant.branchId === branchId && grant.permissions.includes(permission));
}

/** DI token of the service's own way to read the grants of a manager (business-owner: its table; schedule: its copy) */
export const MANAGER_GRANTS_RESOLVER = Symbol('MANAGER_GRANTS_RESOLVER');

export interface ManagerGrantsResolver {
  /** The grants of the manager in the business, or `[]` when they have none (revoked, never granted) */
  grantsOf(tenantId: string, userId: string): Promise<readonly ManagerGrant[]>;
}
