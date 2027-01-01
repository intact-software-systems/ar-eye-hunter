import type { AuthAccountTarget } from './auth-mutation-contracts.ts';

/** The account a command names, as one text: `username=…` or `client=…`. */
export function toAuthAccountTargetIdentity(target: AuthAccountTarget): string {
    return target.kind === 'username'
        ? `username=${encodeURIComponent(target.normalizedUsername)}`
        : `client=${encodeURIComponent(target.clientId)}`;
}
