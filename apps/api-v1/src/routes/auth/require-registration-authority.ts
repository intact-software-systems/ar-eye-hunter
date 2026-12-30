import { constantTimeAuthDigestEqual } from '@shared-server/rallar-system/auth/credentials/constant-time-auth-digest-equal.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import type { RegistrationRefusalCode } from '@shared/api/api-config.ts';

import { authorizationDenied, RequestAuthFailure } from '../../services/request-auth-service.ts';
import type { ConfigRouteDependencies } from '../config-route.ts';

interface RegistrationAuthorityInput {
    readonly req: { header(name: string): string | undefined; };
    readonly invitationCode: string | undefined;
    readonly dependencies: Pick<ConfigRouteDependencies, 'authentication' | 'requireApiAuthSession'>;
}

/** Refuses a registration before any password is derived and before it reaches AppInbox. */
export async function requireRegistrationAuthority(input: RegistrationAuthorityInput): Promise<void> {
    const { authentication } = input.dependencies;
    if (authentication.registrationMode === 'public') {
        return;
    }
    if (authentication.registrationMode === 'admin') {
        await requireRegistrationAdmin(input);
        return;
    }
    if (!input.invitationCode && await isRegistrationAdmin(input)) {
        return;
    }
    await requireInvitationCode(input.invitationCode, authentication.registrationInvitationCode);
}

async function requireInvitationCode(presented: string | undefined, expected: string | null): Promise<void> {
    if (expected === null) {
        throw registrationRefused('registration-closed', 'New accounts are closed');
    }
    if (!presented) {
        throw registrationRefused('invitation-code-required', 'A new account needs an invitation code');
    }
    const [presentedDigest, expectedDigest] = await Promise.all([hashAuthSecret(presented), hashAuthSecret(expected)]);
    if (!constantTimeAuthDigestEqual(presentedDigest, expectedDigest)) {
        throw registrationRefused('invitation-code-refused', 'The invitation code is not valid');
    }
}

async function requireRegistrationAdmin({ req, dependencies }: RegistrationAuthorityInput): Promise<void> {
    const authSession = await dependencies.requireApiAuthSession(req);
    if (!dependencies.authentication.adminClientIds.includes(authSession.clientId)) {
        throw authorizationDenied('Forbidden: admin auth session required to register users');
    }
}

/** A page sends the session it holds with every request, so a player's own or an ended one is no failure here. */
async function isRegistrationAdmin(input: RegistrationAuthorityInput): Promise<boolean> {
    if (input.req.header('authorization') === undefined) {
        return false;
    }
    try {
        await requireRegistrationAdmin(input);
        return true;
    }
    catch (error) {
        if (error instanceof RequestAuthFailure) {
            return false;
        }
        throw error;
    }
}

function registrationRefused(code: RegistrationRefusalCode, message: string) {
    return authorizationDenied(`Forbidden: ${message}`, code);
}
