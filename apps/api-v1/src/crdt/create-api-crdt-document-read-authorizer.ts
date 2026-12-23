import type { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { CrdtMutationAuthorityDecision } from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-contracts.ts';
import type {
    RallarCrdtServerDocumentAuthorizationInput
} from '@shared-server/rallar-system/crdt/realtime/rallar-crdt-server-contracts.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { RallarCrdtDocumentRef } from '@shared/crdt/mod.ts';

import {
    createApiCrdtDocumentAccessAuthorizer,
    type ApiCrdtDocumentAuthorizerDependencies
} from './create-api-crdt-document-authorizer.ts';

export interface AuthorizeCrdtDocumentReadInput {
    readonly document: RallarCrdtDocumentRef;
    readonly session: Pick<AuthSession, 'clientId' | 'sessionId'>;
}

export type ApiCrdtDocumentReadAuthorizer = (
    input: AuthorizeCrdtDocumentReadInput
) => Promise<CrdtMutationAuthorityDecision>;

export interface ApiCrdtLiveReadAuthorizerDependencies {
    readonly readSession: AuthSessionRepository['findBySessionId'];
    readonly authorizeRead: ApiCrdtDocumentReadAuthorizer;
    readonly nowEpochMs: () => number;
}

/** The one rule for who may read a document, over HTTP and over the live connection. */
export function createApiCrdtDocumentReadAuthorizer(
    dependencies: ApiCrdtDocumentAuthorizerDependencies
): ApiCrdtDocumentReadAuthorizer {
    const authorizeDocumentAccess = createApiCrdtDocumentAccessAuthorizer(dependencies);
    return ({ document, session }) =>
        authorizeDocumentAccess({
            document,
            actorPrincipalId: session.clientId,
            sessionId: session.sessionId
        });
}

/** A socket can outlive its sign-in, so the session is read again. AppInbox authorizes updates on its own. */
export function createApiCrdtLiveReadAuthorizer(
    dependencies: ApiCrdtLiveReadAuthorizerDependencies
): (input: RallarCrdtServerDocumentAuthorizationInput) => Promise<boolean> {
    return async ({ kind, document, trusted }) => {
        if (kind === 'update') {
            return true;
        }
        const session = await dependencies.readSession(trusted.sessionId);
        if (session === undefined || session.expiresAtEpochMs <= dependencies.nowEpochMs()) {
            return false;
        }
        return (await dependencies.authorizeRead({ document, session })).allowed;
    };
}
