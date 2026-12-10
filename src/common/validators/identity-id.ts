import { ValidationOptions, matches, registerDecorator } from 'class-validator';

/**
 * Any id written as a UUID (8-4-4-4-12 hexadecimal digits), whatever its version and variant.
 *
 * The id of a PERSON is the `sub` that the identity provider gives it, and Cognito in AWS makes them like `e4b85448-4081-7070-7bc5-7e49c186209c`: it looks like a UUID but its variant
 * bits are not those of the standard, and `@IsUUID()` (validator.js 13.15 and later) refuses it with "must be a UUID". The emulator of the local environment makes standard ones, so nothing
 * failed there. The ids that the database makes (`uuid_generate_v4`: businesses, services, appointments…) are standard: keep `@IsUUID()` for them.
 */
export const IDENTITY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** class-validator: the property is the id of a person (the `sub` of the identity provider: `userId`, `customerUserId`, `invitedBy`…), a UUID of any version and variant */
export function IsIdentityId(options?: ValidationOptions) {
  return (target: object, propertyName: string): void => {
    registerDecorator({
      name: 'isIdentityId',
      target: target.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => typeof value === 'string' && matches(value, IDENTITY_ID_PATTERN),
        // The same words as `@IsUUID()`, so the messages that the clients already know do not change
        defaultMessage: () => '$property must be a UUID',
      },
    });
  };
}
