import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    decodeALControlMessage,
    newALNackControlMessage,
    type ALNackPayload,
    type ALPeerControlMessage
} from '@shared/al-contracts/al-control.ts';
import { toALSeqRangesText } from '@shared/al-contracts/al-seq-range.ts';

import { drainUntil } from '../advance-until.ts';
import { toControlTuples } from './rtc-relay-chain-test-support.ts';
import type { GapChain } from './rtc-relay-gap-chain-fixture.ts';

import { signTestALReceiptControl, toTestALNackPayload } from '../../al-control-test-payloads.ts';

type GapNackControl = Extract<ALPeerControlMessage, { type: 'nack'; }>;

interface GapNackInput {
    readonly fromPeerId: string;
    readonly logicalRecipientPeerId: string;
    /** The copy whose arrival revealed the gap: the NACK names it. */
    readonly revealing: ALMessage;
    /** The control's own id; absent, `leaf-gap-` and its sender. */
    readonly controlMsgId?: string;
    /** The relay the NACK is addressed to; absent, `r`. */
    readonly toPeerId?: string;
}

/** The leaf's controls to the relay, once its gap NACK is among them. */
export async function readLeafControls(gap: GapChain): Promise<readonly ALMessage[]> {
    await drainUntil(async () => findGapNack(await gap.leaf.readSent('r')) !== undefined);
    return await gap.leaf.readSent('r');
}

/** The relay's controls to the origin, once a gap NACK it forwarded is among them. */
export async function readRelayUpwardControls(gap: GapChain): Promise<readonly ALMessage[]> {
    await drainUntil(async () => findGapNack(await gap.relay.readSent('a')) !== undefined);
    return await gap.relay.readSent('a');
}

/** The number of the gap request `control` makes for `recipientPeerId`; undefined for any other control. */
export function readGapRequestNumber(control: ALMessage, recipientPeerId: string): number | undefined {
    const parsed = decodeALControlMessage(control).right;
    return parsed?.type === 'nack' && parsed.payload.reason === 'gap' && parsed.payload.logicalRecipientPeerId === recipientPeerId
        ? parsed.payload.gapRequestNumber
        : undefined;
}

/** The status of each ACK the leaf sent for `message` in its own name. */
export function readOwnAcks(controls: readonly ALPeerControlMessage[], message: ALMessage): readonly string[] {
    return controls.flatMap((control) =>
        control.type === 'ack' && control.payload.ackedMsgId === message.id.msgId && control.payload.logicalRecipientPeerId === 'c'
            ? [control.payload.status]
            : []
    );
}

export function readGapNack(controls: readonly ALMessage[]): GapNackControl {
    const nack = findGapNack(controls);
    if (nack === undefined) {
        throw new Error('The leaf sent no gap NACK');
    }
    return nack;
}

/** The leaf's gap NACK as the message it sent. */
export function readGapNackMessage(controls: readonly ALMessage[]): ALMessage {
    const message = controls.find((control) => findGapNack([control]) !== undefined);
    if (message === undefined) {
        throw new Error('The leaf sent no gap NACK');
    }
    return message;
}

export function findGapNack(controls: readonly ALMessage[]): GapNackControl | undefined {
    for (const control of controls) {
        const parsed = decodeALControlMessage(control).right;
        if (parsed?.type === 'nack' && parsed.payload.reason === 'gap') {
            return parsed;
        }
    }
    return undefined;
}

/** Each NACK the relay sent, as its control tuple, the track it asks about, and its missing ranges. */
export function readRelayedNacks(controls: readonly ALPeerControlMessage[]) {
    return controls.flatMap((control) =>
        control.type === 'nack'
            ? [{
                control: toControlTuples([control])[0],
                orderingKey: control.payload.orderingKey,
                missingRanges: toALSeqRangesText(control.payload.missingRanges ?? [])
            }]
            : []
    );
}

/** A gap NACK `fromPeerId` sends the relay, asking for seq 2 on the track the leaf entered. */
/** Signed by its sender's own key when the chain keys it; a stranger to the room sends it unsigned. */
export async function toGapNack(gap: GapChain, input: GapNackInput): Promise<ALMessage> {
    const { fromPeerId, revealing } = input;
    const nack = { type: 'nack', payload: toGapNackPayload(gap, input) } as const;
    const key = gap.chain.keys[fromPeerId];
    return newALNackControlMessage(
        { v: 4, msgId: input.controlMsgId ?? `leaf-gap-${fromPeerId}`, ts: Date.now(), senderId: fromPeerId, traceId: revealing.id.traceId },
        key === undefined ? nack.payload : (await signTestALReceiptControl(key, nack)).payload
    );
}

function toGapNackPayload(gap: GapChain, input: GapNackInput): ALNackPayload {
    const { fromPeerId, revealing } = input;
    return toTestALNackPayload({
        msgId: revealing.id.msgId,
        fromPeerId,
        toPeerId: input.toPeerId ?? 'r',
        originPeerId: revealing.id.senderId,
        logicalRecipientPeerId: input.logicalRecipientPeerId,
        reason: 'gap',
        orderingKey: readLeafTrackKey(gap),
        expectedSeq: 2,
        missingRanges: [{ from: 2, to: 2 }],
        observedAtEpochMs: Date.now()
    });
}

/** The key of the track the leaf entered, as its receive pipeline stated it. */
export function readLeafTrackKey(gap: GapChain): string {
    const entered = gap.leaf.diagnostics.find((event) => event.kind === 'ordering-position');
    if (entered?.kind !== 'ordering-position') {
        throw new Error('The leaf entered no track');
    }
    return entered.trackKey;
}
