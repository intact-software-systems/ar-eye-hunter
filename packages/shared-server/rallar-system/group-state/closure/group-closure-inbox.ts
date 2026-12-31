import {
    decodeAdminRoomCloseResponse,
    type AdminRoomCloseResponse
} from '@shared/api/admin-moderation/admin-room-close-response.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { Either } from '@shared/resilience/Either.ts';

import {
    AppInboxType,
    toAppInboxCommandAttempt,
    type AppInboxEnqueue,
    type AppInboxMessageContext
} from '../../app-inbox/app-inbox-contracts.ts';
import type { AppInboxFailure } from '../../app-inbox/app-inbox-failure.ts';
import { encodeAppInboxCommand, encodeAppInboxResult } from '../../app-inbox/app-inbox-registration-codecs.ts';
import { GROUP_STATE_APP_INBOX_TOPIC } from '../../app-inbox/app-inbox-topics.ts';
import type { AppInboxCommandClient } from '../../app-inbox/client/app-inbox-command-client.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletion
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import type { AppInboxHandlerRegistry } from '../../app-inbox/handler/app-inbox-handler-registry.ts';
import type { AppInboxTransactionWriter } from '../../app-inbox/handler/app-inbox-transaction-writer.ts';
import type { IssuedAuthSession } from '../../auth/persistence/auth-session-types.ts';
import { groupStateGroupStorageKey } from '../persistence/aggregate/group-aggregate-storage-keys.ts';
import { decodeGroupRetentionIngress } from '../retention/group-retention-service.ts';
import {
    decodeGroupClosureCommand,
    type GroupClosureService
} from './group-closure-service.ts';

export interface GroupClosureRequest {
    readonly groupRef: GroupRef;
    readonly requestId: string;
    readonly traceId: string;
}

interface SubmitGroupClosureInput {
    readonly request: GroupClosureRequest;
    readonly administrator: IssuedAuthSession;
    readonly service: GroupClosureService;
    readonly client: AppInboxCommandClient;
    readonly nowEpochMs: () => number;
}

interface GroupClosureInboxDependencies {
    readonly service: GroupClosureService;
    readonly transactionWriter: AppInboxTransactionWriter;
    readonly wakeQueue: (() => void) | undefined;
}

export async function submitGroupClosure(
    input: SubmitGroupClosureInput
): Promise<Either<AppInboxFailure, AdminRoomCloseResponse>> {
    const { administrator, client, nowEpochMs, request, service } = input;
    const command: GroupClosureService.Command = {
        groupRef: request.groupRef,
        requestId: request.requestId,
        administratorClientId: administrator.clientId,
        administratorSessionId: administrator.sessionId
    };
    const received: AppInboxEnqueue = {
        type: AppInboxType.GROUP_CLOSE,
        topicId: GROUP_STATE_APP_INBOX_TOPIC,
        resourceId: `group-close:${administrator.clientId}:${request.requestId}`,
        contextId: groupStateGroupStorageKey(request.groupRef),
        senderId: administrator.clientId,
        data: encodeAppInboxCommand(command, 'Room close command')
    };
    return await client.reserveMaterializedAndWaitForResult({
        received,
        placeholder: { ...received, traceId: request.traceId, data: null },
        materialize: async () => ({
            ...received,
            authority: encodeAppInboxCommand(service.capture(command, nowEpochMs()), 'Room close ingress')
        })
    }, decodeAdminRoomCloseResponse);
}

export function registerGroupClosureInbox(
    registry: AppInboxHandlerRegistry,
    dependencies: GroupClosureInboxDependencies
): void {
    registry.registerHandler({
        type: AppInboxType.GROUP_CLOSE,
        decodeCommand: decodeGroupClosureCommand,
        encodeResult: (result: AdminRoomCloseResponse) => encodeAppInboxResult(result, 'Room close result'),
        writeQueuedCommand: (command, context) => writeQueuedGroupClosure(dependencies, command, context)
    });
}

async function writeQueuedGroupClosure(
    dependencies: GroupClosureInboxDependencies,
    command: GroupClosureService.Command,
    context: AppInboxMessageContext<AdminRoomCloseResponse>
): Promise<AdminRoomCloseResponse> {
    const { service, transactionWriter } = dependencies;
    const ingress = decodeGroupRetentionIngress(context.enqueue.authority);
    if (!jsonEquals(ingress.command, service.capture(command, ingress.command.observedAtEpochMs).command)) {
        throw new TypeError('Room close queue identity differs from its command');
    }
    const read = await service.read(command, ingress, toAppInboxCommandAttempt(context));
    const computed = service.compute(read);
    const issue = service.validate(read, computed)[0];
    if (issue) {
        throw issue.cause;
    }
    if (computed.outcome === 'absent') {
        throw new TypeError('A room close without a room passed validation');
    }
    const completionInput = {
        ...transactionWriter.readCompletionFacts(context),
        durableResult: computed.result,
        status: EntityStatus.COMPLETED
    };
    const completion = computeAppInboxCompletion(completionInput);
    const completionIssue = validateAppInboxCompletion(completionInput, completion)[0];
    if (completionIssue) {
        throw completionIssue.cause;
    }
    const result = await transactionWriter.writeComputedMutation(
        context,
        completion,
        (transaction) => service.write(transaction, computed)
    );
    dependencies.wakeQueue?.();
    return result;
}
