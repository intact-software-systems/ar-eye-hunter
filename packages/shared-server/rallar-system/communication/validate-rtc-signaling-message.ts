import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALMessageRejection } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { Either } from '@shared/resilience/Either.ts';
import { decodeRtcSignalingEnvelope } from '@shared/webrtc/decode-rtc-signaling-message.ts';

/** Whether a message is a well-formed RTC signal of its sender. It must name the room its delivery checks (D1256). */
export function validateRtcSignalingMessage(message: ALMessage): Either<ALMessageRejection, ALMessage> {
    return decodeRtcSignalingEnvelope(message).fold(
        (rejection) => Either.ofLeft(rejection),
        () =>
            readALTargetGroupRef(message) === undefined
                ? Either.ofLeft({ code: 'malformed', message: 'RTC signaling message names no room' })
                : Either.ofRight(message)
    );
}
