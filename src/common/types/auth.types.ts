/**
 * Authentication and Authorization Types
 */

export enum UserRole {
  SUPER_ADMIN = 'super_admin',
  BUSINESS_OWNER = 'business_owner',
  BUSINESS_STAFF = 'business_staff',
  /** Runs one or more branches of a business with the permissions the owner granted (see access.types.ts) */
  BRANCH_MANAGER = 'branch_manager',
  CUSTOMER = 'customer',
  GUEST = 'guest',
}

export enum TenantType {
  ADMIN = 'admin',
  BUSINESS = 'business',
  CUSTOMER = 'customer',
}
