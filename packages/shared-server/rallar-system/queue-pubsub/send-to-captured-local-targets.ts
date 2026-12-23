import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import type { ALOutboundCapturedPolicy } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import { type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { type Timers } from '@shared/resilience/timers.ts';
import { validateWsQueueBoxServerRecipientAuthority } from '@shared/services/ws-queue-box-server/scope/requires-ws-queue-box-server-recipient-scope.ts';
import {
    toWsQueueBoxServerCapturedSendInput,
    toWsQueueBoxServerHeldSessionPolicy
} from '@shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-captured-send-input.ts';
import type { WsQueueBoxServerClusterPublication } from '@shared/services/ws-queue-box-server/ws-queue-box-server-cluster-publication.ts';
import type {
    WsCapturedRecipientEligibilityFilters,
    WsServerLiveSendResult
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { ExpectedConnectionHolds } from '@shared/websocket/expected-connection-holds.ts';
import { HeldSendChain } from '@shared/websocket/held-send-chain.ts';
import { readCapturedSendEligibility, toCapturedSendDrops } from './read-captured-send-eligibility.ts';

export interface SendToCapturedLocalTargetsInput {
    readonly message: ALMessage;
    readonly entry: ResourceEntry;
    readonly policy: ALOutboundCapturedPolicy | undefined;
    readonly sentPositions: Readonly<Record<string, number>> | null;
    /** The captured sessions this attempt's dequeue dropped; undefined when no dequeue judged this send. */
    readonly judgedDrops: readonly string[] | undefined;
}

/** What a captured local send needs of the instance it runs on. */
export interface CapturedLocalSendDependencies {
    readonly wsQBoxServerService: WsQueueBoxServerClusterPublication.LocalDelivery;
    readonly capturedRecipientEligibilityFilters:
        | Pick<WsCapturedRecipientEligibilityFilters, 'local' | 'socket'>
        | undefined;
    readonly timers: Timers;
    /** One session's held sends, run one after the other so they reach it in the order they were held. */
    readonly heldSends: HeldSendChain;
}

/** A row with failed sends is retried, and its redelivery reaches the awaited session; only a settled row is held. */
export function deferAwaitedCapturedRecipients(
    input: SendToCapturedLocalTargetsInput,
    result: Pick<WsServerLiveSendResult, 'failedCount' | 'supersededPeerIds'>,
    dependencies: CapturedLocalSendDependencies
): ExpectedConnectionHolds.AudienceHold {
    const { policy } = input;
    if (result.failedCount > 0 || policy === undefined) {
        return { heldCount: 0, evictedCount: 0 };
    }
    return dependencies.heldSends.holdForAudience(
        dependencies.wsQBoxServerService.socket.expectedConnections,
        policy.admittedAudience ?? [],
        {
            expiresAtEpochMs: input.entry.audit.expiryTs.epochMilliseconds,
            refusedIds: result.supersededPeerIds,
            isRefused: (sessionId) =>
                dependencies.wsQBoxServerService.resolveSupersededPeerIds(policy).includes(sessionId),
            send: async (sessionId) => {
                await sendToCapturedLocalTargets({
                    ...input,
                    policy: toWsQueueBoxServerHeldSessionPolicy(policy, sessionId),
                    judgedDrops: undefined
                }, dependencies);
            }
        }
    );
}

export async function sendToCapturedLocalTargets(
    input: SendToCapturedLocalTargetsInput,
    dependencies: Omit<CapturedLocalSendDependencies, 'heldSends'>
): Promise<WsServerLiveSendResult> {
    const { message, entry, policy } = input;
    if (
        (policy?.principalTargetId !== undefined || policy?.accountView !== undefined) &&
        validateWsQueueBoxServerRecipientAuthority(message, policy, entry.key).length > 0
    ) {
        throw new ALAdmissionCorruptionError(
            JSON.stringify(entry.key),
            new TypeError('Captured WS recipient authority differs from the publication target')
        );
    }
    const eligibility = await readCapturedSendEligibility({
        message,
        key: entry.key,
        policy,
        frozen: dependencies.wsQBoxServerService.requiresFrozenAudience(message),
        judgedDrops: input.judgedDrops
    }, dependencies);
    const result = dependencies.wsQBoxServerService.sendToTargetsWithResult(toWsQueueBoxServerCapturedSendInput({
        message,
        key: entry.key,
        policy,
        eligibleSessionIds: eligibility.eligibleSessionIds,
        sentPositions: input.sentPositions
    }));
    await dependencies.wsQBoxServerService.writeOutsideAudience(
        message,
        [...result.belowPositionPeerIds, ...toCapturedSendDrops(policy, eligibility)],
        'open-here'
    );
    return result;
}
