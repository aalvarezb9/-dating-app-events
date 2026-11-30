import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { AccessScope, BranchPermission, UNRESTRICTED_SCOPE } from '../types/access.types';

export const PERMISSION_KEY = 'branch_permission';

/**
 * The permission a branch manager needs for the route. The owner needs none. A route a manager may reach has `@Roles(BUSINESS_OWNER, BRANCH_MANAGER)` and this: a manager
 * on a route without it is refused (fail closed).
 */
export const RequiresPermission = (permission: BranchPermission) => SetMetadata(PERMISSION_KEY, permission);

/** The `AccessScope` the `RolesGuard` worked out for the request (unrestricted for the owner) */
export const Scope = createParamDecorator((_data: unknown, ctx: ExecutionContext): AccessScope => ctx.switchToHttp().getRequest().accessScope ?? UNRESTRICTED_SCOPE);

/** Marks a route any manager of the business may use whatever they were granted (e.g. "the branches I run"): the scope is every branch they have a grant for */
export const ANY_PERMISSION = '*';
export const ForAnyManager = () => SetMetadata(PERMISSION_KEY, ANY_PERMISSION);
