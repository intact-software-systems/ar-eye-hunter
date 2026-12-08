import { Temporal } from '@js-temporal/polyfill';

import type { ALOutboundAdmissionStore, ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { computeALOutboundDispatch } from '@shared/alm/outbound/compute-al-outbound-dispatch.ts';
import { toALOutboundAckTimeoutEffectId } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';
import type { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import {
    createOutboundCanonicalEntry,
    createOutboundMessage,
    readOutboundTestAdmission,
    trackOutboundTestAcks
} from '../../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../../outbound-test-payload.ts';

import { toTestALAckPayload } from '../../../../al-control-test-payloads.ts';

/** One durable copy whose `hop` receipt expects the receiver. */
const RECEIPTED_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    msg,
    dropReasonCode: undefined,
    lane: 'durable',
    preparedMessages: [{ text: msg.id.msgId }],
    ackTracking: trackOutboundTestAcks(['receiver'])
});

/** How the repair dispatch re-tracks the open receipt: a later deadline, or the receiver's ACK it read completes it. */
export type OutboundTestRetrack = 'moves-deadline' | 'completes-receipt';

/** The status of each ACK-timeout row after the repair dispatch's commit. */
export interface RetrackedOutboundTestTimers {
    /** The row the admission wrote for the receipt's first deadline. */
    readonly replaced: EntityStatus | undefined;
    /** The row the repair dispatch wrote for the moved deadline; absent when it completed the receipt. */
    readonly written: EntityStatus | undefined;
}

/**
 * Admits one receipted message, then commits a repair dispatch of it one second later, which re-tracks the open
 * receipt row as `retrack` says.
 */
export async function retrackOutboundTestReceipt(
    store: ALOutboundAdmissionStore<OutboundTestPayload>,
    retrack: OutboundTestRetrack
): Promise<RetrackedOutboundTestTimers> {
    const message = createOutboundMessage(`retracked-${retrack}`);
    const admission = await readOutboundTestAdmission({
        store,
        message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: Date.now },
        planner: RECEIPTED_PLANNER
    });
    requireCommitted(await store.commitBundle(admission));
    const read = await store.readOutgoingMessage({
        msg: message,
        planner: RECEIPTED_PLANNER,
        observedCanonicalEntry: undefined,
        intent: 'repair',
        stampsAppliedSupersedence: false
    });
    if (read.pendingAck === undefined) {
        throw new Error('Expected the admission to open the receipt row');
    }
    const receiverAck = toTestALAckPayload({ ackedMsgId: message.id.msgId, fromPeerId: 'receiver', toPeerId: message.id.senderId });
    const computed = computeALOutboundDispatch({
        read: {
            ...read,
            nowMs: read.nowMs + 1_000,
            acks: retrack === 'completes-receipt' ? [receiverAck] : read.acks
        },
        outboxEntry: createOutboundCanonicalEntry(store, message, Temporal.Now.instant()),
        dispatchAtMs: Date.now(),
        intent: 'repair',
        phase: 'immediate',
        options: { attemptIdentity: 'retrack' }
    });
    requireCommitted(await store.commitBundle(computed.bundle!));
    const written = computed.bundle!.durableEffects.find((effect) => effect.payload.kind === 'ack-timeout');
    return {
        replaced: await readWorkStatus(store, toALOutboundAckTimeoutEffectId(read.pendingAck)),
        written: written === undefined ? undefined : await readWorkStatus(store, written.effectId)
    };
}

async function readWorkStatus(
    store: ALOutboundAdmissionStore<OutboundTestPayload>,
    effectId: string
): Promise<EntityStatus | undefined> {
    return (await store.readWork(toALOutboundWorkKey(store.namespace, effectId)))?.status;
}

function requireCommitted(outcome: string): void {
    if (outcome !== 'committed') {
        throw new Error(`Expected the commit to land, received ${outcome}`);
    }
}
