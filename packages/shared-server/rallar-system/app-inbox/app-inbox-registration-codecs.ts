import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

import { decodeBoundedJsonWireValue, encodeJsonWireValue, type JsonWireValue } from '../protocol/json-wire-identity.ts';
import { AppInboxCommandTooLargeError } from './app-inbox-contracts.ts';

export function decodeNullAppInboxCommand(value: JsonWireValue): null {
    if (value !== null) {
        throw new TypeError('AppInbox command data must be null');
    }
    return null;
}

/** A queue message holds the whole command, so one that is above the payload limit by itself is refused here. */
export function encodeAppInboxCommand<Command>(
    command: Command,
    label: string
): JsonWireValue {
    const { payloadBytes } = AL_MESSAGE_RESOURCE_LIMITS;
    return decodeBoundedJsonWireValue(command, label, payloadBytes).fold(
        () => {
            throw new AppInboxCommandTooLargeError(`${label} exceeds ${payloadBytes} bytes`);
        },
        (value) => value
    );
}

export function encodeAppInboxResult<Result>(
    result: Result,
    label: string
): JsonWireValue {
    return encodeJsonWireValue(result, label);
}
