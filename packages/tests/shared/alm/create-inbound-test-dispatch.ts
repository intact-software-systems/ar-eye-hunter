import { onTestFinished } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { ALInboundAdmittedDelivery } from '@shared/alm/inbound/al-inbound-admitted-delivery.ts';
import type { ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { decodeALInboundWorkEntry, type ALPersistedInboundEffect } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';

import {
    INBOUND_TEST_EFFECT_PREPARATION,
    planInboundTestMessage,
    readInboundTestAdmission
} from './inbound-runtime-test-fixture.ts';

export interface InboundTestDispatch {
    readonly delivery: ALInboundAdmittedDelivery;
    /** One message id per dispatch, so a delivery that never reached the page reads as an empty list. */
    readonly dispatched: readonly string[];
}

/**
 * The admitted delivery the runtime composes, over the caller's own stores and on the caller's own
 * clock, so a pin can drive one row from its readiness read through its dispatch without a rotation
 * around it. Absent, `canDispatchMessage` registers a consumer for every message.
 */
export function createInboundTestDispatch(
    stores: ALInboundRuntimeStores,
    nowMs: () => number,
    canDispatchMessage?: (msg: ALMessage) => boolean
): InboundTestDispatch {
    const dispatched: string[] = [];
    const delivery = new ALInboundAdmittedDelivery({
        receiptProofs: { kind: 'carrier-authenticated' },
        admissionStore: stores.admissionStore,
        lane: 'durable',
        effectWorkerId: 'inbound-test-dispatch',
        diagnostics: undefined,
        planIncomingMessage: planInboundTestMessage,
        canDispatchMessage,
        dispatchInboxEntry: async (entry) => {
            dispatched.push(decodePersistedALMessage(entry.resource).id.msgId);
        },
        clock: { nowMs },
        workClock: { nowMs },
        effectPreparation: INBOUND_TEST_EFFECT_PREPARATION,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        orderingObserver: 'addressed',
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        conversationLook: {
            noteNotice: () => undefined,
            noteDelivered: () => undefined
        }
    });
    onTestFinished(() => delivery.dispose());
    return { delivery, dispatched };
}

/** Commits one message's real admission and returns the `dispatch-local` row it left behind. */
export async function readInboundTestDispatchEffect(
    stores: ALInboundRuntimeStores,
    msg: ALMessage
): Promise<ALPersistedInboundEffect> {
    const { admissionStore, workQueue } = stores;
    const committed = await admissionStore.commitBundle(await readInboundTestAdmission(admissionStore, msg));
    if (committed !== 'committed') {
        throw new Error(`The admission of ${msg.id.msgId} left no committed work: ${committed}`);
    }
    for (const key of await workQueue.getAllKeys()) {
        const entry = await workQueue.getItem(key);
        if (entry === undefined) {
            continue;
        }
        const effect = decodeALInboundWorkEntry(entry, admissionStore.namespace);
        if (effect.payload.kind === 'dispatch-local' && effect.payload.message.msgId === msg.id.msgId) {
            return effect;
        }
    }
    throw new Error(`The admission of ${msg.id.msgId} wrote no dispatch-local row`);
}
