import { AL_MESSAGE_ENVELOPE_VERSION, type ALMessage } from '../../al-contracts/al-contract.ts';
import { decodeALControlMessage, prepareALNackControlMessage } from '../../al-contracts/al-control.ts';
import type { ALMessageRejection } from '../../al-contracts/al-message-persistence-validation.ts';
import { toALMessageWithoutTransport } from '../../al-contracts/to-al-message-without-transport.ts';
import { jsonEquals } from '../../repository/state-utils.ts';
import { Either } from '../../resilience/Either.ts';

/**
 * A control refused because a parked control of other content holds its identity. Its sender is answered with an
 * `identity-conflict` NACK about the control's own id: no copy of that identity can ever be admitted.
 */
export type ALControlIdentityConflict = Readonly<{
    kind: 'rejected';
    reason: string;
    senderNack: 'identity-conflict';
}>;

/** Who answers a refused control, and the id and clock its answer carries. */
export interface ToALIdentityConflictNackInput {
    readonly control: ALMessage;
    readonly selfPeerId: string;
    readonly nackMsgId: string;
    readonly nowMs: number;
}

/**
 * The parked row holds this very control, so the control waits on it; any other content is refused. A copy whose
 * per-copy transport fields differ, as a relay or the cluster outbox carries it, is the same control.
 */
export function validateALParkedControlIdentity(
    candidate: ALMessage,
    parked: ALMessage
): Either<ALControlIdentityConflict, ALMessage> {
    return jsonEquals(toALMessageWithoutTransport(candidate), toALMessageWithoutTransport(parked))
        ? Either.ofRight(candidate)
        : Either.ofLeft({
            kind: 'rejected',
            reason: `Another control holds the identity of control ${candidate.id.msgId} from ${candidate.id.senderId}`,
            senderNack: 'identity-conflict'
        });
}

export function isALControlIdentityConflict(
    result: Readonly<{ kind: string; senderNack?: 'identity-conflict'; }>
): result is ALControlIdentityConflict {
    return result.kind === 'rejected' && result.senderNack === 'identity-conflict';
}

/** The answer to a refused control, from this peer to the control's sender, speaking for this peer alone. */
export function toALIdentityConflictNack(input: ToALIdentityConflictNackInput): ALMessage {
    const { control, selfPeerId, nowMs } = input;
    const prepared = prepareALNackControlMessage(
        {
            v: AL_MESSAGE_ENVELOPE_VERSION,
            msgId: input.nackMsgId,
            senderId: selfPeerId,
            ts: nowMs,
            traceId: control.id.traceId
        },
        {
            msgId: control.id.msgId,
            fromPeerId: selfPeerId,
            toPeerId: control.id.senderId,
            logicalRecipientPeerId: selfPeerId,
            originPeerId: control.id.senderId,
            reason: 'identity-conflict',
            observedAtEpochMs: nowMs,
            proof: null
        }
    );
    const nack = prepared.right;
    assertALIdentityConflictNackFits(nack, prepared.left);
    return nack;
}

/** The NACK repeats the ids and peers of a control already admitted, so it fits every limit that control met. */
function assertALIdentityConflictNackFits(
    nack: ALMessage | undefined,
    rejection: ALMessageRejection | undefined
): asserts nack is ALMessage {
    if (nack === undefined) {
        throw new TypeError(`An identity-conflict NACK does not fit the limits its control met: ${rejection?.message}`);
    }
}

export function isALIdentityConflictNack(message: ALMessage): boolean {
    const control = decodeALControlMessage(message).right;
    return control?.type === 'nack' && control.payload.reason === 'identity-conflict';
}
