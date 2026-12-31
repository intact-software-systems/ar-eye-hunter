import type { RallarMiddlewareRuntime } from '@shared-server/rallar-system/middleware/rallar-middleware-runtime.ts';
import type { RallarTimingSink } from '@shared-server/rallar-system/observability/timing.ts';
import { PSqlStateEventRetentionRepository } from '@shared-server/rallar-system/state-events/retention/p-sql-state-event-retention-repository.ts';
import { StateEventRetentionInboxService } from '@shared-server/rallar-system/state-events/retention/state-event-retention-inbox-service.ts';
import type { StateEventRetention } from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';

import type { ApiV1MutationRuntime } from '../composition/create-api-v1-mutation-runtime.ts';

interface CreateStateEventRetentionInboxServiceInput {
    readonly runtime: Pick<RallarMiddlewareRuntime, 'inboxQueueReader' | 'wakeQueueEngine'>;
    readonly mutation: ApiV1MutationRuntime;
    readonly limits: StateEventRetention.Limits;
    readonly timing: RallarTimingSink;
}

export function createStateEventRetentionInboxService(
    input: CreateStateEventRetentionInboxServiceInput
): StateEventRetentionInboxService {
    const { runtime, mutation } = input;
    return new StateEventRetentionInboxService({
        inboxQueueReader: runtime.inboxQueueReader,
        resourceInboxRepository: mutation.resourceInboxRepository.entries,
        resourceInboxResultsRepository: mutation.resourceInboxResultsRepository,
        database: mutation.database,
        events: new PSqlStateEventRetentionRepository(mutation.database)
    }, {
        serviceId: mutation.serviceId,
        finishedRetentionMs: mutation.appInboxFinishedRetentionMs,
        limits: input.limits,
        timing: input.timing,
        options: mutation.appInboxOptions,
        wakeOwningQueue: runtime.wakeQueueEngine
    });
}
