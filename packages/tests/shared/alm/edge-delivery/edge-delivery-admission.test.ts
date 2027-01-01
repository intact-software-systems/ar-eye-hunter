import { expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_EDGE_COPY_TYPE_ID } from '@shared/al-contracts/audience-path/al-edge-delivery-type-ids.ts';
import { EdgeCopyOutcomes } from '@shared/alm/edge-delivery/edge-copy-outcomes.ts';
import { decodeEdgeCopyHead } from '@shared/alm/edge-delivery/edge-delivery-frames.ts';
import { EDGE_DELIVERY_DEFAULT_POLICY } from '@shared/alm/edge-delivery/edge-delivery-policy.ts';
import { EdgeDelivery } from '@shared/alm/edge-delivery/edge-delivery.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { NO_SAVED_SENDS } from '../../multicast/rtc-relay-overlay-fixture.ts';
import { createRoomSend } from './edge-delivery-room-fixture.ts';

it('sends no second copy while the carrier still decides on the first, whose position the next message may get', async () => {
    let nowMs = 1_000_000;
    const frames: ALMessage[] = [];
    const answers: ((result: ALOutboundEnqueueResult) => void)[] = [];
    const queueEngine = new InboxOutboxEngine({ nowEpochMs: () => nowMs, random: () => 0, reportTaskFailure: () => {} });
    const edge = new EdgeDelivery({
        selfSessionId: 'a',
        sends: true,
        policy: EDGE_DELIVERY_DEFAULT_POLICY,
        confirmationJoin: undefined,
        carrier: {
            readEdgeSend: (message) => ({ message, receiptWaitMs: 8_000, isSaved: false }),
            enqueueLegIfAbsent: (frame) => {
                frames.push(frame);
                return new Promise((resolve) => answers.push(resolve));
            },
            enqueueUncharged: async (frame) => {
                frames.push(frame);
                return toResult(frame, { kind: 'admitted', durable: false, queuedAttempts: 1 });
            },
            cancel: () => {},
            readRoomSessionIds: () => undefined
        },
        outcomes: new EdgeCopyOutcomes(() => {}),
        settlements: () => {},
        savedSends: NO_SAVED_SENDS,
        diagnostics: undefined,
        queueEngine,
        nowMs: () => nowMs,
        random: () => 0,
        newStreamId: () => 'stream'
    });
    const refused = edge.admitSend(createListSend('first'), 'hand-over');
    nowMs += 600;
    edge.acceptFrame(createEmptyConfirmation());
    answers[0]!(toResult(frames[0]!, { kind: 'unroutable', reason: 'circuit-open', detail: '' }));
    await refused;

    void edge.admitSend(createListSend('second'), 'hand-over');

    expect(frames.filter(({ payload }) => payload.typeId === AL_EDGE_COPY_TYPE_ID).map((frame) => decodeEdgeCopyHead(frame)?.stamp.position))
        .toEqual([1, 1]);
});

function toResult(message: ALMessage, verdict: ALOutboundEnqueueResult['verdict']): ALOutboundEnqueueResult {
    return { verdict, message, entries: [], trackedReceiptAlgo: 'none' };
}

/** A room send to the list of `b` and `c`. */
function createListSend(text: string): ALMessage {
    const message = createRoomSend('a', text);
    return message.targets?.mode === 'multicast'
        ? { ...message, targets: { ...message.targets, recipientPeerIds: ['b', 'c'], snapshotVersion: 1 } }
        : expect.fail('A room send is a multicast.');
}

/** An arrival that says nothing, which makes the page look at what is due. */
function createEmptyConfirmation(): ALMessage {
    const message = createListSend('');
    return { ...message, targets: { ...message.targets!, recipientPeerIds: ['a'] }, payload: { typeId: 'al.edge.confirmation', resource: '[]' } } as ALMessage;
}
