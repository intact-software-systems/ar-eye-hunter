import { computeUtf8ByteLength } from '../encoding/compute-utf8-byte-length.ts';
import { fnv1a64 } from '../queuebox/AppQueueIdentity.ts';
import { Either } from '../resilience/Either.ts';
import type { ALMessage } from './al-contract.ts';
import { AL_CONTROL_ACK_BUNDLE_TYPE_ID, AL_CONTROL_ACK_TYPE_ID } from './al-control-type-ids.ts';
import { decodeALAckBundlePayload } from './al-control-value-codec.ts';
import { newALAckControlMessage, parseALControlMessage, type ALAckPayload } from './al-control.ts';
import type { ALMessageRejection } from './al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from './al-message-resource-limits.ts';

/** What one ACK of a bundle says for itself, its author's signature among it. */
export type ALBundledAck = Pick<ALAckPayload, 'logicalRecipientPeerId' | 'status' | 'observedAtEpochMs' | 'proof'>;

/**
 * Several ACKs of one message that one peer sends one neighbour over RTC, in one frame. The envelope names both peers,
 * and each ACK is rebuilt where the frame arrives, so no rule about ACKs knows of it.
 */
export interface ALAckBundlePayload extends Pick<ALAckPayload, 'ackedMsgId' | 'originPeerId'> {
    readonly confirmations: readonly ALBundledAck[];
}

interface ALAckToSend {
    readonly msg: ALMessage;
    readonly ack: ALAckPayload;
}

/** The controls to send, with the RTC ACKs of one message to one neighbour in one frame, in the place of their first. */
export function toALAckBundles(controls: readonly ALMessage[]): readonly ALMessage[] {
    const groups = new Map<string, ALMessage[]>();
    for (const msg of controls) {
        const ack = readRtcAck(msg);
        const key = ack === undefined
            ? JSON.stringify([msg.id.msgId])
            : JSON.stringify([ack.fromPeerId, ack.toPeerId, ack.originPeerId, ack.ackedMsgId]);
        groups.set(key, [...groups.get(key) ?? [], msg]);
    }
    return [...groups.values()].flatMap(toFrames);
}

/** The ACKs of one bundle, each as its peer would have sent it alone. */
export function decodeALAckBundle(msg: ALMessage): Either<ALMessageRejection, readonly ALMessage[]> {
    try {
        if (msg.targets?.mode !== 'unicast') {
            throw new TypeError('ACK bundle is addressed to no single receiver');
        }
        const { toPeerId } = msg.targets;
        const { ackedMsgId, originPeerId, confirmations } = decodeALAckBundlePayload(JSON.parse(msg.payload.resource));
        return Either.ofRight(
            confirmations.map((confirmation, index) =>
                newALAckControlMessage({ ...msg.id, msgId: `${msg.id.msgId}:${index}` }, {
                    ...confirmation,
                    ackedMsgId,
                    originPeerId,
                    fromPeerId: msg.id.senderId,
                    toPeerId,
                    carrier: 'rtc'
                })
            )
        );
    }
    catch (error) {
        return Either.ofLeft({
            code: 'malformed',
            message: error instanceof TypeError ? error.message : 'ACK bundle must contain valid JSON'
        });
    }
}

function readRtcAck(msg: ALMessage): ALAckPayload | undefined {
    if (msg.payload.typeId !== AL_CONTROL_ACK_TYPE_ID) {
        return undefined;
    }
    const control = parseALControlMessage(msg);
    return control?.type === 'ack' && control.payload.carrier === 'rtc' ? control.payload : undefined;
}

/** One frame for the whole group, or halves of it while that one would pass a limit. */
function toFrames(group: readonly ALMessage[]): readonly ALMessage[] {
    if (group.length === 1) {
        return group;
    }
    const acks = group.map((msg) => ({ msg, ack: readRtcAck(msg)! }));
    const bundle = toBundle(acks);
    if (
        group.length <= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries &&
        computeUtf8ByteLength(bundle.payload.resource) <= AL_MESSAGE_RESOURCE_LIMITS.payloadBytes
    ) {
        return [bundle];
    }
    const half = Math.ceil(group.length / 2);
    return [...toFrames(group.slice(0, half)), ...toFrames(group.slice(half))];
}

/** Named by the ACKs in it, so handing the same ones over again names the same frame. */
function toBundle(acks: readonly ALAckToSend[]): ALMessage {
    const { msg, ack: { ackedMsgId, originPeerId } } = acks[0]!;
    const payload: ALAckBundlePayload = {
        ackedMsgId,
        originPeerId,
        confirmations: acks.map(({ ack: { logicalRecipientPeerId, status, observedAtEpochMs, proof } }) => ({
            logicalRecipientPeerId,
            status,
            observedAtEpochMs,
            proof
        }))
    };
    return {
        ...msg,
        id: { ...msg.id, msgId: `acks:${fnv1a64(JSON.stringify(acks.map((each) => each.msg.id.msgId)))}` },
        payload: { ...msg.payload, typeId: AL_CONTROL_ACK_BUNDLE_TYPE_ID, resource: JSON.stringify(payload) }
    };
}
