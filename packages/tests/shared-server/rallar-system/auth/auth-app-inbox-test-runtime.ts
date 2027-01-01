import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import { createHmacAuthCredentialIssuer } from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import type { AuthCredentialIssuer } from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { ResourceInboxCompletionNotifications } from '@shared/queuebox/resource-inbox/resource-inbox-completion-notifications.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import type { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import {
    createAppInboxTestResilience,
    TestResourceInbox,
    TestResourceInboxResults
} from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import type { AppInboxTestDatabase, AppInboxTestDatabaseOptions } from '../app-inbox/test-support/app-inbox-test-database-contracts.ts';
import { createAppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';

export interface AuthInboxTestHarness {
    readonly queue: TestResourceInbox;
    readonly results: TestResourceInboxResults;
    readonly reader: InboxQueueReader;
    readonly service: AppAuthInboxService;
}

export interface AuthInboxTestRuntime extends AuthInboxTestHarness {
    readonly credentialIssuer: AuthCredentialIssuer;
    readonly database: AppInboxTestDatabase;
}

interface CreateAuthInboxTestRuntimeInput {
    readonly runtimeRepository: FakeRuntimeStateRepository;
    readonly serviceId: string;
    readonly credentialSecret: string;
    readonly databaseOptions?: AppInboxTestDatabaseOptions;
    readonly credentialIssuer?: AuthCredentialIssuer;
    readonly passwordDerivationAdmission?: AuthPasswordDerivationAdmission;
    readonly nowEpochMs?: () => number;
    readonly newAuthMessageId?: () => string;
    readonly wakeOwningQueue?: () => void;
    readonly adminClientIds?: readonly string[];
    /** Present, the service records its phase lines into it. */
    readonly timing?: RallarTimingSink;
}

interface RunAuthInboxCommandInput<Result> {
    readonly pending: Promise<Either<AppInboxFailure, Result>>;
    readonly queue: TestResourceInbox;
    readonly reader: InboxQueueReader;
    readonly minimumEntries?: number;
}

export function createAuthInboxTestHarness(
    runtime: FakeRuntimeStateRepository,
    serviceId = 'auth-test-service'
): AuthInboxTestHarness {
    return createAuthInboxTestRuntime({
        runtimeRepository: runtime,
        serviceId,
        credentialSecret: `${serviceId}-secret-0123456789abcdef`
    });
}

export function createAuthInboxTestRuntime({
    runtimeRepository,
    serviceId,
    credentialSecret,
    databaseOptions,
    credentialIssuer: credentialIssuerInput,
    passwordDerivationAdmission,
    nowEpochMs,
    newAuthMessageId,
    wakeOwningQueue,
    adminClientIds,
    timing
}: CreateAuthInboxTestRuntimeInput): AuthInboxTestRuntime {
    const queue = new TestResourceInbox();
    const results = new TestResourceInboxResults();
    const reader = new InboxQueueReader(queue, {
        newLaneConcurrency: 1,
        completionNotifications: ResourceInboxCompletionNotifications.createDefault()
    });
    const credentialIssuer = credentialIssuerInput ??
        createHmacAuthCredentialIssuer(credentialSecret);
    const database = createAppInboxTestDatabase(queue, results, {
        ...databaseOptions,
        runtimeRepository
    });
    const service = new AppAuthInboxService(
        {
            inboxQueueReader: reader,
            resourceInboxRepository: queue,
            resourceInboxResultsRepository: results,
            database: database,
            authMutationService: createAuthMutationService({ runtimeRepository, serviceId, adminClientIds }),
            credentialIssuer: credentialIssuer,
            passwordDerivationAdmission: passwordDerivationAdmission ??
                new AuthPasswordDerivationAdmission({ maxConcurrentDerivations: 2 })
        },
        {
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            serviceId: serviceId,
            authFactNowEpochMs: nowEpochMs,
            newAuthMessageId,
            wakeOwningQueue,
            timing,
            options: { phaseTiming: timing !== undefined }
        }
    );
    return { queue, results, reader, service, credentialIssuer, database };
}

export async function runAuthInboxCommand<Result>({
    pending,
    queue,
    reader,
    minimumEntries = 1
}: RunAuthInboxCommandInput<Result>): Promise<Either<AppInboxFailure, Result>> {
    await queue.waitForEntryCount(minimumEntries);
    await reader.dequeueInbox(
        InboxQueueReader.INBOX_DEQUEUE_TYPES,
        createAppInboxTestResilience()
    );
    return await pending;
}
