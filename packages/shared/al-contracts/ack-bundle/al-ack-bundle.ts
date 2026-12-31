import { computeUtf8ByteLength } from '../../encoding/compute-utf8-byte-length.ts';
import { fnv1a64 } from '../../queuebox/AppQueueIdentity.ts';
import { Either } from '../../resilience/Either.ts';
import type { ALMessage } from '../al-contract.ts';
import { AL_CONTROL_ACK_BUNDLE_TYPE_ID, AL_CONTROL_ACK_TYPE_ID } from '../al-control-type-ids.ts';
import {
    decodeALControlMessage,
    newALAckControlMessage,
    parseALControlMessage,
    type ALAckPayload
} from '../al-control.ts';
import type { ALMessageRejection } from '../al-message-persistence-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '../al-message-resource-limits.ts';
import { decodeALAckBundlePayload } from './decode-al-ack-bundle-payload.ts';

/**
 * Several ACKs of one message that one peer sends one neighbour over RTC, in one frame. The envelope names both peers.
 * A relay admits the ACKs of a frame in one step (`decodeALAcks`), a lone ACK as a bundle of one.
 */
export interface ALAckBundlePayload extends Pick<ALAckPayload, 'ackedMsgId' | 'originPeerId'> {
    /** What each ACK says for itself, its author's signature among it. */
    readonly confirmations: readonly Pick<
        ALAckPayload,
        'logicalRecipientPeerId' | 'status' | 'observedAtEpochMs' | 'proof'
    >[];
}

interface ToALAckMessagesInput {
    readonly id: ALMessage['id'];
    /** Of one message, from one peer to one neighbour, over RTC when they are several; never none. */
    readonly acks: readonly ALAckPayload[];
}

/** The controls to send, with the RTC ACKs of one message to one neighbour in one frame, in the place of their first. */
export function toALAckBundles(controls: readonly ALMessage[]): readonly ALMessage[] {
    const groups = new Map<string, { readonly msgs: ALMessage[]; readonly acks: ALAckPayload[]; }>();
    for (const msg of controls) {
        const acks = readRtcAcks(msg);
        const [first] = acks;
        const key = first === undefined
            ? JSON.stringify([msg.id.msgId])
            : JSON.stringify([first.fromPeerId, first.toPeerId, first.originPeerId, first.ackedMsgId]);
        const group = groups.get(key) ?? { msgs: [], acks: [] };
        group.msgs.push(msg);
        group.acks.push(...acks);
        groups.set(key, group);
    }
    return [...groups.values()].flatMap(({ msgs, acks }) =>
        msgs.length === 1 ? msgs : toALAckMessages({ id: { ...msgs[0]!.id, msgId: toFrameId(msgs) }, acks })
    );
}

/** One message for all the ACKs, or halves of them while that one would pass a limit; a lone one in its own form. */
export function toALAckMessages({ id, acks }: ToALAckMessagesInput): readonly ALMessage[] {
    if (acks.length === 1) {
        return [newALAckControlMessage(id, acks[0]!)];
    }
    const bundle = toBundle(id, acks);
    if (
        acks.length <= AL_MESSAGE_RESOURCE_LIMITS.collectionEntries &&
        computeUtf8ByteLength(bundle.payload.resource) <= AL_MESSAGE_RESOURCE_LIMITS.payloadBytes
    ) {
        return [bundle];
    }
    const half = Math.ceil(acks.length / 2);
    return [
        ...toALAckMessages({ id: { ...id, msgId: `${id.msgId}:0` }, acks: acks.slice(0, half) }),
        ...toALAckMessages({ id: { ...id, msgId: `${id.msgId}:1` }, acks: acks.slice(half) })
    ];
}

/** The ACKs an ACK message states, a lone one as a bundle of one; any other message is refused `unsupported`. */
export function decodeALAcks(msg: ALMessage): Either<ALMessageRejection, readonly ALAckPayload[]> {
    if (msg.payload.typeId === AL_CONTROL_ACK_BUNDLE_TYPE_ID) {
        return decodeALBundledAcks(msg);
    }
    return decodeALControlMessage(msg).fold<Either<ALMessageRejection, readonly ALAckPayload[]>>(
        (rejection) => Either.ofLeft(rejection),
        (control) =>
            control.type === 'ack'
                ? Either.ofRight([control.payload])
                : Either.ofLeft({ code: 'unsupported', message: 'AL control states no acknowledgement' })
    );
}

/** The ACKs of one bundle, each as its peer would have sent it alone. */
export function decodeALAckBundle(msg: ALMessage): Either<ALMessageRejection, readonly ALMessage[]> {
    return decodeALBundledAcks(msg).mapRight((acks) =>
        acks.map((ack, index) => newALAckControlMessage({ ...msg.id, msgId: `${msg.id.msgId}:${index}` }, ack))
    );
}

function decodeALBundledAcks(msg: ALMessage): Either<ALMessageRejection, readonly ALAckPayload[]> {
    try {
        if (msg.targets?.mode !== 'unicast') {
            throw new TypeError('ACK bundle is addressed to no single receiver');
        }
        const acks = decodeALAckBundlePayload(JSON.parse(msg.payload.resource), {
            fromPeerId: msg.id.senderId,
            toPeerId: msg.targets.toPeerId
        });
        return decodeALControlMessage(toFirstAckAlone(msg, acks)).mapRight(() => acks);
    }
    catch (error) {
        return Either.ofLeft({
            code: 'malformed',
            message: error instanceof TypeError ? error.message : 'ACK bundle must contain valid JSON'
        });
    }
}

/** The first ACK in the bundle's envelope. All of them share that envelope, so it is allowed when this message is. */
function toFirstAckAlone(bundle: ALMessage, acks: readonly ALAckPayload[]): ALMessage {
    return {
        ...bundle,
        payload: { ...bundle.payload, typeId: AL_CONTROL_ACK_TYPE_ID, resource: JSON.stringify(acks[0]) }
    };
}

function readRtcAcks(msg: ALMessage): readonly ALAckPayload[] {
    if (msg.payload.typeId === AL_CONTROL_ACK_BUNDLE_TYPE_ID) {
        return decodeALBundledAcks(msg).right ?? [];
    }
    const control = msg.payload.typeId === AL_CONTROL_ACK_TYPE_ID ? parseALControlMessage(msg) : undefined;
    return control?.type === 'ack' && control.payload.carrier === 'rtc' ? [control.payload] : [];
}

/** Named by the messages in it, so handing the same ones over again names the same frame. */
function toFrameId(msgs: readonly ALMessage[]): string {
    return `acks:${fnv1a64(JSON.stringify(msgs.map(({ id }) => id.msgId)))}`;
}

function toBundle(id: ALMessage['id'], acks: readonly ALAckPayload[]): ALMessage {
    const [first] = acks;
    const { ackedMsgId, originPeerId } = first!;
    const payload: ALAckBundlePayload = {
        ackedMsgId,
        originPeerId,
        confirmations: acks.map(({ logicalRecipientPeerId, status, observedAtEpochMs, proof }) => ({
            logicalRecipientPeerId,
            status,
            observedAtEpochMs,
            proof
        }))
    };
    const lone = newALAckControlMessage(id, first!);
    return {
        ...lone,
        payload: { ...lone.payload, typeId: AL_CONTROL_ACK_BUNDLE_TYPE_ID, resource: JSON.stringify(payload) }
    };
}
