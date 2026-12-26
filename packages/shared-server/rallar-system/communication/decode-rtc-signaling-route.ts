import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALMessageRejection } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { Either } from '@shared/resilience/Either.ts';
import { decodeRtcSignalingEnvelope } from '@shared/webrtc/decode-rtc-signaling-message.ts';

export interface RtcSignalingRoute {
    readonly toId: string;
    /** The room the signal names (D1256): the relay delivers it only between current members of that room. */
    readonly room: GroupRef;
}

export function decodeRtcSignalingRoute(message: ALMessage): Either<ALMessageRejection, RtcSignalingRoute> {
    return decodeRtcSignalingEnvelope(message).fold(
        (rejection) => Either.ofLeft(rejection),
        (signal) => {
            const room = readALTargetGroupRef(message);
            return room === undefined
                ? Either.ofLeft({ code: 'malformed', message: 'RTC signaling message names no room' })
                : Either.ofRight({ toId: signal.toId, room });
        }
    );
}

export function validateRtcSignalingMessage(message: ALMessage): Either<ALMessageRejection, ALMessage> {
    return decodeRtcSignalingRoute(message).fold(
        (rejection) => Either.ofLeft(rejection),
        () => Either.ofRight(message)
    );
}
