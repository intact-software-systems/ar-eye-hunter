import { decodeALAcks } from '../../al-contracts/ack-bundle/al-ack-bundle.ts';
import { isALRoomSend } from '../../al-contracts/al-audience-narrowing.ts';
import type { ALMessage } from '../../al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_BUNDLE_TYPE_ID, isALServerControlMessage } from '../../al-contracts/al-control-type-ids.ts';
import {
    decodeALControlMessage,
    toALControlRecipientPeerId,
    type ALAckPayload,
    type ALNackPayload,
    type ALPeerControlMessage,
    type ALRepairPayload
} from '../../al-contracts/al-control.ts';
import { resolveALFrozenMulticastAudience } from '../../al-contracts/al-frozen-multicast-audience.ts';
import type { ALMessageRejection } from '../../al-contracts/al-message-persistence-validation.ts';
import { isALOwnWord } from '../../al-contracts/receipt-proof/al-receipt-proof.ts';
import type { StateScope } from '../../api/state-types.ts';
import { Either } from '../../resilience/Either.ts';
import type { ALInboundMessageRuntime } from './al-inbound-message-runtime.ts';

/** Who an inbound runtime receives for: itself, and the origins whose receiver ACKs it aggregates. */
export interface ALInboundReceiver {
    readonly selfPeerId: string;
    /**
     * Why a receiver's ACK addressed to its origin, from a WS session authenticated in `senderScope`, may not be
     * admitted here as that origin's aggregating relay hop; undefined admits it. The WS server answers for the
     * messages it aggregates.
     */
    readonly readRelayedAckRejection: (
        ack: ALAckPayload,
        controlIdentity: ALMessage['id'],
        senderScope: StateScope
    ) => Promise<ALMessageRejection | undefined>;
    /**
     * Why a session's NACK or repair addressed to another session, the origin of a track this receiver relays, may
     * not be admitted here for that origin's row; undefined admits it. The WS server answers for the rows it relays.
     */
    readonly readRelayedRepairRequestRejection: (
        request: ALNackPayload | ALRepairPayload,
        requesterPeerId: string
    ) => Promise<ALMessageRejection | undefined>;
}

const NOT_THIS_RECEIVER: ALMessageRejection = {
    code: 'unauthorized',
    message: 'Control is addressed to another local receiver'
};

const NONE_KEPT_OFF_WS: ALMessageRejection = {
    code: 'unauthorized',
    message: 'A none-kept NACK reaches its origin over WS alone, where the server judges it by the room it names'
};

export function toALInboundReceiver(
    selfPeerId: string,
    readRelayedAckRejection: ALInboundReceiver['readRelayedAckRejection'] | undefined,
    readRelayedRepairRequestRejection: ALInboundReceiver['readRelayedRepairRequestRejection'] | undefined
): ALInboundReceiver {
    return {
        selfPeerId,
        readRelayedAckRejection: readRelayedAckRejection ?? (() => Promise.resolve(NOT_THIS_RECEIVER)),
        readRelayedRepairRequestRejection: readRelayedRepairRequestRejection ??
            (() => Promise.resolve(NOT_THIS_RECEIVER))
    };
}

export async function readALInboundMessageAuthorization(
    msg: ALMessage,
    source: ALInboundMessageRuntime.Source,
    receiver: ALInboundReceiver
): Promise<Either<ALMessageRejection, ALMessage>> {
    if (source.kind !== 'trusted-server' && isALSenderBoundToPeer(msg, source) && msg.id.senderId !== source.peerId) {
        return Either.ofLeft({ code: 'unauthorized', message: 'AL origin does not match the authenticated peer' });
    }
    if (source.kind === 'rtc-peer' && msg.targets?.mode === 'unicast' && msg.targets.toPeerId !== receiver.selfPeerId) {
        return Either.ofLeft({
            code: 'unauthorized',
            message: 'Direct RTC envelope is addressed to another recipient'
        });
    }
    if (
        source.kind === 'rtc-peer' && msg.targets?.mode === 'multicast' &&
        !resolveALFrozenMulticastAudience(msg.targets)
    ) {
        return Either.ofLeft({ code: 'malformed', message: 'RTC room multicast carries no frozen audience' });
    }
    if (msg.payload.typeId.startsWith('al.control.')) {
        const rejection = await readALInboundControlRejection(msg, source, receiver);
        if (rejection) {
            return Either.ofLeft(rejection);
        }
    }
    return Either.ofRight(msg);
}

/**
 * A WS session sends only as itself. Over RTC, every copy that is no room send -- a unicast, or a copy that is
 * room-scoped by its topic alone -- travels only over its origin's own channel, which no relay forwards; a room send's
 * origin is proven by the publisher proof RTC requires of it instead (`isRtcPublisherProofRequired`), so no RTC copy is
 * neither (Q6).
 */
function isALSenderBoundToPeer(msg: ALMessage, source: ALInboundMessageRuntime.PeerSource): boolean {
    return source.kind === 'ws-client' || !isALRoomSend(msg);
}

/**
 * A receipt and an ordering report are the server's word, so only the trusted server speaks one. A WS session never relays, so
 * its ACK or NACK speaks only for itself, whoever it is addressed to. Any other control is for this receiver,
 * or a session's receiver ACK, NACK or repair a relaying WS server admits for the origin it names. A WS
 * session's `none-kept` NACK names no row such a server holds: the server's ingress judges it by its room instead.
 */
async function readALInboundControlRejection(
    msg: ALMessage,
    source: ALInboundMessageRuntime.Source,
    receiver: ALInboundReceiver
): Promise<ALMessageRejection | undefined> {
    if (msg.payload.typeId === AL_CONTROL_ACK_BUNDLE_TYPE_ID) {
        // A bundle speaks for its envelope's sender to its envelope's target, both bound to the peer channel above.
        return source.kind === 'rtc-peer'
            ? decodeALAcks(msg).left
            : { code: 'unsupported', message: 'AL acknowledgement bundle travels only between RTC peers' };
    }
    const decoded = decodeALControlMessage(msg);
    if (decoded.left) {
        return decoded.left;
    }
    const control = decoded.right!;
    if (isALServerControlMessage(control) && source.kind !== 'trusted-server') {
        return { code: 'unauthorized', message: `AL ${control.type} control comes only from the trusted server` };
    }
    if (
        (control.type === 'ack' || control.type === 'nack') && source.kind === 'ws-client' &&
        !isALOwnWord(control.payload)
    ) {
        const controlName = control.type === 'ack' ? 'acknowledgement' : 'NACK';
        return {
            code: 'unauthorized',
            message: `AL ${controlName} from a WS session speaks for another recipient than its sender`
        };
    }
    if (control.type === 'nack' && control.payload.reason === 'none-kept' && source.kind !== 'trusted-server') {
        return source.kind === 'rtc-peer' ? NONE_KEPT_OFF_WS : undefined;
    }
    if (toALControlRecipientPeerId(control) === receiver.selfPeerId) {
        return undefined;
    }
    if (source.kind !== 'ws-client' || isALServerControlMessage(control)) {
        return NOT_THIS_RECEIVER;
    }
    return await readALInboundRelayedControlRejection({
        msg,
        control,
        readSenderScope: () => Promise.resolve(source.authenticatedScope),
        receiver
    });
}

/** A WS session's control addressed past this receiver, and where the scope its sender speaks in is read. */
export interface ReadALInboundRelayedControlRejectionInput {
    readonly msg: ALMessage;
    readonly control: ALPeerControlMessage;
    readonly readSenderScope: () => Promise<StateScope | undefined>;
    readonly receiver: ALInboundReceiver;
}

/**
 * The receiver's checks that read its current audience, for a WS session's control addressed past this receiver: its
 * receiver ACK for the origin it names, judged in the scope `readSenderScope` answers, or its NACK or repair for that
 * origin's row. Only an ACK reads the scope; one that answers none leaves the ACK to its admission, which finds no row.
 */
export async function readALInboundRelayedControlRejection(
    input: ReadALInboundRelayedControlRejectionInput
): Promise<ALMessageRejection | undefined> {
    const { msg, control, readSenderScope, receiver } = input;
    if (control.type !== 'ack') {
        return await receiver.readRelayedRepairRequestRejection(control.payload, msg.id.senderId);
    }
    const senderScope = await readSenderScope();
    return senderScope === undefined
        ? undefined
        : await receiver.readRelayedAckRejection(control.payload, msg.id, senderScope);
}
