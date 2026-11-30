import { Injectable, CanActivate, ExecutionContext, ForbiddenException, Inject, Optional } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { ANY_PERMISSION, PERMISSION_KEY } from '../decorators/permission.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { IS_INTERNAL_API_KEY } from '../decorators/internal-api.decorator';
import { UserRole } from '../types/auth.types';
import { AccessScope, BranchPermission, MANAGER_GRANTS_RESOLVER, ManagerGrantsResolver, UNRESTRICTED_SCOPE } from '../types/access.types';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    /** Only the services a branch manager can reach provide it (business-owner and schedule) */
    @Optional() @Inject(MANAGER_GRANTS_RESOLVER) private readonly grants?: ManagerGrantsResolver,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // Check if route is public
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // Internal routes have no user: InternalApiKeyGuard (applied by @InternalApi()) is their barrier
    const isInternal = this.reflector.getAllAndOverride<boolean>(IS_INTERNAL_API_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic || isInternal) {
      return true;
    }

    // Get required roles from @Roles() decorator
    const requiredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      [context.getHandler(), context.getClass()],
    );

    // Fail closed: a private route that forgot its @Roles() is a mistake, and "any authenticated user"
    // (a customer included) is the worst way to find out. Declare @Roles(...) or @Public().
    if (!requiredRoles || requiredRoles.length === 0) {
      throw new ForbiddenException('This route declares no roles');
    }

    // Check if user has required role
    const request = context.switchToHttp().getRequest();
    const { user } = request;

    if (!user) {
      throw new ForbiddenException('User not authenticated');
    }

    const hasRole = requiredRoles.some((role: UserRole) => user.role === role);

    if (!hasRole) {
      throw new ForbiddenException(
        `Access denied. Required roles: ${requiredRoles.join(', ')}`,
      );
    }

    request.accessScope = user.role === UserRole.BRANCH_MANAGER ? await this.managerScope(context, user) : UNRESTRICTED_SCOPE;
    return true;
  }

  /** What a manager reaches in this route: the branches where they hold the permission it asks for. No permission declared, no grants or none for it: refused */
  private async managerScope(context: ExecutionContext, user: { tenantId: string; userId: string }): Promise<AccessScope> {
    // A service that knows no grants (auth: the profile and the password of the person) lets a route that names the role through, with no reach over any branch
    if (!this.grants) {
      return { unrestricted: false, branchIds: [], grants: [] };
    }
    const permission = this.reflector.getAllAndOverride<BranchPermission | typeof ANY_PERMISSION>(PERMISSION_KEY, [context.getHandler(), context.getClass()]);
    if (!permission) {
      throw new ForbiddenException('branch_manager.error.route_not_for_managers');
    }
    const grants = await this.grants.grantsOf(user.tenantId, user.userId);
    const branchIds = grants.filter((grant) => permission === ANY_PERMISSION || grant.permissions.includes(permission)).map((grant) => grant.branchId);
    if (branchIds.length === 0) {
      throw new ForbiddenException('branch_manager.error.permission_missing');
    }
    return { unrestricted: false, branchIds, grants };
  }
}
