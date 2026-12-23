import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { PSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import type { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import { createHmacAuthCredentialIssuer } from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';

const SQL_AUTH_INBOX_TEST_SERVICE_ID = 'sql-auth-inbox-test';

export interface CreateSqlAuthInboxTestServiceInput {
    readonly sql: PSqlSql;
    /** The reader that handles the auth commands, shared with the other inbox services of the test. */
    readonly inbox: InboxQueueReader;
    readonly resourceInbox: PSqlResourceInboxRepository;
    readonly resourceInboxResults: ResourceInboxResultsRepository;
}

/** The auth AppInbox service over a SQL inbox: a ticket it issues is numbered by the row the database gave its request. */
export function createSqlAuthInboxTestService(input: CreateSqlAuthInboxTestServiceInput): AppAuthInboxService {
    return new AppAuthInboxService(
        {
            inboxQueueReader: input.inbox,
            resourceInboxRepository: input.resourceInbox.entries,
            resourceInboxResultsRepository: input.resourceInboxResults,
            database: input.sql,
            authMutationService: createAuthMutationService({
                runtimeRepository: new PSqlRuntimeStateRepository(input.sql),
                serviceId: SQL_AUTH_INBOX_TEST_SERVICE_ID
            }),
            credentialIssuer: createHmacAuthCredentialIssuer('sql-auth-inbox-test-secret-0123456789abcdef'),
            passwordDerivationAdmission: new AuthPasswordDerivationAdmission({ maxConcurrentDerivations: 1 })
        },
        {
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            serviceId: SQL_AUTH_INBOX_TEST_SERVICE_ID,
            timing: undefined,
            options: { waitRetryIntervalMsecs: 1, waitMaxRetryIntervalMsecs: 5, waitJitterRatio: 0 }
        }
    );
}
