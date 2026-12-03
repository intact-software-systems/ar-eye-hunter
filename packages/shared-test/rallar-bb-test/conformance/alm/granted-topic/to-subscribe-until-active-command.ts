import type { RallarBlackBoxTestCommand } from '../../../rallar-black-box-test-contracts.ts';

import { toPollLoopChildId, toPollLoopCommand } from '../poll/alm-conformance-poll-commands.ts';
import { SUBSCRIPTION_COMMAND_TIMEOUT_MS, SUBSCRIPTION_PHASE_MS } from './subscription-phase-budgets.ts';

/** An election of any recipe's connection, its commands named by the caller. */
export interface SubscribeUntilActiveInput {
    readonly pollCommandId: string;
    readonly subscribeCommandId: string;
    readonly assertCommandId: string;
    readonly connection: string;
    readonly subscriptionId: string;
}

/**
 * Elects the connection's session to receive its granted topic under `subscriptionId`, until one attempt's election is
 * `active`: a refusal, such as one before the server holds the session's `subscribe`, only makes the poll ask again.
 */
export function toSubscribeUntilActiveCommand(input: SubscribeUntilActiveInput): RallarBlackBoxTestCommand {
    return toPollLoopCommand({
        commandId: input.pollCommandId,
        phaseMs: SUBSCRIPTION_PHASE_MS,
        commands: [
            {
                kind: 'messages.subscribe',
                commandId: input.subscribeCommandId,
                connection: input.connection,
                subscriptionId: input.subscriptionId,
                timeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS
            },
            {
                kind: 'assert',
                commandId: input.assertCommandId,
                source: `resultCache.${
                    toPollLoopChildId(input.pollCommandId, 1, input.subscribeCommandId)
                }.value.status`,
                operator: 'equals',
                expected: 'active',
                timeoutMs: SUBSCRIPTION_COMMAND_TIMEOUT_MS
            }
        ]
    });
}
