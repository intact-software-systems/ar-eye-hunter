import { Either } from '@shared/resilience/Either.ts';

import type { BlackBoxRallarProductSocketFault } from '../black-box-rallar-operation-contracts.ts';
import {
    decodeBlackBoxCommandString,
    isBlackBoxCommandRecord,
    type BlackBoxRallarCommandRecord,
    type BlackBoxRallarInputIssue
} from '../decode-black-box-rallar-command-input.ts';

const PRODUCT_SOCKET_ACTIONS = ['close', 'reopen', 'receive-all'] as const;

export function decodeProductSocketFault(
    value: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, BlackBoxRallarProductSocketFault> {
    const faultId = decodeBlackBoxCommandString(value.faultId);
    if (faultId === undefined) {
        return Either.ofLeft({ message: 'fault.inject.faultId is required.' });
    }
    const action = decodeProductSocketAction(value.action);
    return action === undefined
        ? Either.ofLeft({
            message: 'fault.inject.action must be close, reopen, receive-all or an object naming withholdReceived ' +
                'on the product-socket carrier.'
        })
        : Either.ofRight({ faultId, carrier: 'product-socket', action });
}

function decodeProductSocketAction(value: unknown): BlackBoxRallarProductSocketFault['action'] | undefined {
    if (!isBlackBoxCommandRecord(value)) {
        return PRODUCT_SOCKET_ACTIONS.find((candidate) => candidate === value);
    }
    const withholdReceived = decodeBlackBoxCommandString(value.withholdReceived);
    return withholdReceived === undefined ? undefined : { withholdReceived };
}
