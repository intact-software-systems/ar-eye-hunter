import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { PSqlResourceInboxEntryRepository } from '@shared-server/queuebox/postgres/p-sql-resource-inbox-entry-repository.ts';
import type { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import type { AppInboxOptions } from '@shared-server/rallar-system/app-inbox/app-inbox-options.ts';
import { AppCrdtInboxService } from '@shared-server/rallar-system/crdt/inbox/app-crdt-inbox-service.ts';
import type * as Crdt from '@shared-server/rallar-system/crdt/mutation/crdt-mutation-contracts.ts';
import { createCrdtMutationService } from '@shared-server/rallar-system/crdt/mutation/create-crdt-mutation-service.ts';
import { PSqlCrdtMutationRepository } from '@shared-server/rallar-system/crdt/persistence/psql-crdt-mutation-repository.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { roomGuestDocumentPolicy } from '@shared/crdt/room-guest-document.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { RallarCrdtDocumentTypePolicy } from '@shared/crdt/mod.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

export interface CurrentMutationSession {
    readonly guestRoom?: GroupRef;
    readonly clientId: string;
    readonly username: string;
    readonly sessionId: string;
    readonly expiresAtEpochMs: number;
}

export interface CurrentMutationAuthority {
    readSession(sessionId: string): Promise<
        | CurrentMutationSession
        | null
        | undefined
    >;
    authorizeDocument(
        command: Crdt.CrdtMutationCommand,
        session: CurrentMutationSession
    ): Promise<Crdt.CrdtMutationAuthorityDecision>;
    readonly adminClientIds: readonly string[];
}

export interface CreateApiCrdtInboxServiceInput {
    readonly inboxQueueReader: InboxQueueReader;
    readonly resourceInboxRepository: PSqlResourceInboxEntryRepository;
    readonly resourceInboxResultsRepository: ResourceInboxResultsRepository;
    readonly database: PSqlSql;
    readonly serviceId: string;
    readonly timing: RallarTimingSink | undefined;
    readonly options: AppInboxOptions;
    readonly finishedRetentionMs: number;
    readonly currentAuthority: CurrentMutationAuthority;
    readonly policies: readonly RallarCrdtDocumentTypePolicy[];
    readonly wakeQueueEngine: () => void;
    readonly auditDelivery?: AppCrdtInboxService.AuditDelivery;
}

interface ApiCrdtMutationAuthorizationDependencies {
    readonly policies: readonly RallarCrdtDocumentTypePolicy[];
    readonly currentAuthority: CurrentMutationAuthority;
    readonly nowEpochMs: () => number;
}

export function createApiCrdtInboxService(
    input: CreateApiCrdtInboxServiceInput
): AppCrdtInboxService {
    const { currentAuthority, policies } = input;
    const authorize = createApiCrdtMutationAuthorizer({
        currentAuthority, policies,
        nowEpochMs: input.options.nowEpochMs ?? Date.now
    });
    const repository = new PSqlCrdtMutationRepository(
        { sql: input.database, authorize },
        { policies }
    );
    return new AppCrdtInboxService(
        {
            inboxQueueReader: input.inboxQueueReader,
            resourceInboxRepository: input.resourceInboxRepository,
            resourceInboxResultsRepository: input.resourceInboxResultsRepository,
            database: input.database,
            mutationReader: createCrdtMutationService({
                repository,
                serviceId: input.serviceId
            }),
            readCurrentSession: async ({ sessionId, atEpochMs }) => {
                const session = await currentAuthority.readSession(sessionId);
                if (!session || session.expiresAtEpochMs <= atEpochMs) {
                    throw Object.assign(new Error('CRDT current session is unavailable'), {
                        code: 'authentication-missing',
                        status: 401
                    });
                }
                if (session.sessionId !== sessionId) {
                    throw Object.assign(new Error('CRDT current session identity differs'), {
                        code: 'authorization-forbidden',
                        status: 403
                    });
                }
                return session;
            },
            wakeQueueEngine: input.wakeQueueEngine,
            auditDelivery: input.auditDelivery
        },
        {
            serviceId: input.serviceId,
            finishedRetentionMs: input.finishedRetentionMs,
            timing: input.timing,
            appInbox: input.options
        }
    );
}

function createApiCrdtMutationAuthorizer(
    dependencies: ApiCrdtMutationAuthorizationDependencies
): (
    command: Crdt.CrdtMutationCommand
) => Promise<Crdt.CrdtMutationAuthorityDecision> {
    return async (command) => {
        const session = await dependencies.currentAuthority.readSession(command.actor.sessionId);
        const nowEpochMs = dependencies.nowEpochMs();
        if (!session) {
            return { allowed: false, code: 'authentication-missing', publicationAuthority: null };
        }
        if (session.expiresAtEpochMs <= nowEpochMs) {
            return { allowed: false, code: 'authentication-expired', publicationAuthority: null };
        }
        if (
            session.clientId !== command.actor.actorId ||
            session.username !== command.actor.principalId ||
            session.sessionId !== command.actor.sessionId ||
            command.responseAudience.senderSessionId !== session.sessionId
        ) {
            return { allowed: false, code: 'authorization-forbidden', publicationAuthority: null };
        }
        if (session.guestRoom && (command.responseAudience.kind !== 'room' ||
            command.operation !== 'append' || !roomGuestDocumentPolicy(command.document, dependencies.policies) || !command.document.roomRef || !isSameGroupRef(command.document.roomRef, session.guestRoom))) {
            return { allowed: false, code: 'authorization-forbidden', publicationAuthority: null };
        }
        // An admin audience proves no publication audience, so the authority is null; the codec refuses it on
        // append, so the null never reaches a WS_OUTBOX compute.
        if (command.responseAudience.kind === 'admin') {
            const allowed = dependencies.currentAuthority.adminClientIds.includes(session.clientId);
            return { allowed, code: allowed ? 'allowed' : 'authorization-forbidden', publicationAuthority: null };
        }
        return await dependencies.currentAuthority.authorizeDocument(command, session);
    };
}
