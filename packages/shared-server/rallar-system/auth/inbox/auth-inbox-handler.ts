import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import type { AppInboxMessageContext } from '../../app-inbox/app-inbox-contracts.ts';
import {
    computeAppInboxCompletion,
    validateAppInboxCompletion
} from '../../app-inbox/handler/app-inbox-completion-computation.ts';
import type { AppInboxMutationTransactionWriter } from '../../app-inbox/handler/app-inbox-transaction-writer.ts';
import { toAppInboxRowNumber } from '../../app-inbox/to-app-inbox-row-number.ts';
import type { AuthMutationService } from '../auth-mutation-service.ts';
import type { AuthCredentialIssuer } from '../credentials/auth-credential-issuer.ts';
import type { AuthMutationIntent, AuthMutationResult } from '../mutation/auth-mutation-contracts.ts';
import { readAuthMutationAttempt } from '../mutation/read-auth-mutation-attempt.ts';
import { toAuthAppInboxType, toAuthIntentContextId } from './auth-app-inbox-routing.ts';

export interface AuthInboxHandlerDependencies {
    readonly mutationService: Omit<AuthMutationService, 'users'>;
    readonly credentialIssuer: AuthCredentialIssuer;
    readonly transactionWriter: AppInboxMutationTransactionWriter;
    readonly nowEpochMs: () => number;
    /** Announces a committed outbound row to this process's queue workers. */
    readonly wakeQueue: (() => void) | undefined;
}

export class AuthInboxHandler {
    private readonly dependencies: AuthInboxHandlerDependencies;

    constructor(dependencies: AuthInboxHandlerDependencies) {
        this.dependencies = dependencies;
    }

    async writeQueuedAuthMutation(
        intent: AuthMutationIntent,
        context: AppInboxMessageContext<AuthMutationResult>
    ): Promise<AuthMutationResult> {
        assertAuthInboxIdentity(intent, context);
        const attempt = {
            traceId: context.message.id.traceId,
            inboxRowNumber: toAppInboxRowNumber(context.entry)
        };
        const read = await readAuthMutationAttempt(intent, attempt, {
            credentialIssuer: this.dependencies.credentialIssuer,
            mutationService: this.dependencies.mutationService,
            nowEpochMs: this.dependencies.nowEpochMs
        });
        return await this.completeAuthMutation(read, context);
    }

    private async completeAuthMutation(
        read: Awaited<ReturnType<typeof readAuthMutationAttempt>>,
        context: AppInboxMessageContext<AuthMutationResult>
    ): Promise<AuthMutationResult> {
        const completionFacts = this.dependencies.transactionWriter.readCompletionFacts(context);
        const computedMutation = this.dependencies.mutationService.compute(
            read.command,
            read.authoritativeState,
            read.facts
        );
        const validationInput = {
            command: read.command,
            read: read.authoritativeState,
            facts: read.facts,
            computed: computedMutation
        };
        const completionInput = {
            ...completionFacts,
            durableResult: computedMutation.result,
            status: EntityStatus.COMPLETED
        } as const;
        const computedCompletion = computeAppInboxCompletion(completionInput);
        const mutationIssues = this.dependencies.mutationService.validate(validationInput);
        if (mutationIssues[0] !== undefined) {
            throw mutationIssues[0].cause;
        }
        const completionIssues = validateAppInboxCompletion(completionInput, computedCompletion);
        if (completionIssues[0] !== undefined) {
            throw completionIssues[0].cause;
        }
        const result = await this.dependencies.transactionWriter.writeComputedMutation(
            context,
            computedCompletion,
            async (transaction) => {
                await this.dependencies.mutationService.write(transaction, computedMutation);
            }
        );
        if (computedMutation.persistence.logoutOutboxes.length > 0) {
            this.dependencies.wakeQueue?.();
        }
        return result;
    }
}

function assertAuthInboxIdentity(
    intent: AuthMutationIntent,
    context: AppInboxMessageContext<AuthMutationResult>
): void {
    const expectedKey = toAppQueueKey({
        topicId: toAuthAppInboxType(intent),
        resourceId: intent.requestId,
        contextId: toAuthIntentContextId(intent)
    });
    if (
        toAuthAppInboxType(intent) !== context.enqueue.type ||
        expectedKey.topicId !== context.entry.key.topicId ||
        expectedKey.resourceId !== context.entry.key.resourceId ||
        expectedKey.contextId !== context.entry.key.contextId
    ) {
        throw new TypeError('Auth AppInbox command identity differs from queue key');
    }
}
