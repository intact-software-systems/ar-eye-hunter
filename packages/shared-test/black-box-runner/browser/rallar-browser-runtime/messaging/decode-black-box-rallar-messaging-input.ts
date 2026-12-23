import {
    decodeAlmFaultRewrite,
    type AlmFaultRewrite
} from '@shared-test/rallar-bb-test/alm/decode-alm-fault-rewrite.ts';
import { AL_DELIVERY_STATES, type ALDeliveryState } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import {
    INDEXED_DB_OPERATION_KINDS,
    INDEXED_DB_OPERATION_OWNERS
} from '@shared/persistence/indexed-db-operation-observer.ts';
import type { ScriptedStorageFault, StorageFaultMatch } from '@shared/persistence/storage-fault-port.ts';
import { Either } from '@shared/resilience/Either.ts';
import { decodeSeededTransportFaultAction } from '@shared/transport-faults/seeded-transport-fault-action.ts';
import type {
    ScriptedTransportFault,
    TransportFaultCarrier,
    TransportFaultMatch
} from '@shared/transport-faults/transport-fault-port.ts';

import type {
    BlackBoxRallarDeliveryHandleInput,
    BlackBoxRallarDeliveryObserveInput,
    BlackBoxRallarProductSocketFault,
    BlackBoxRallarRewriteFault,
    BlackBoxRallarStorageCountersInput
} from '../black-box-rallar-operation-contracts.ts';
import {
    decodeBlackBoxCommandNumber,
    decodeBlackBoxCommandString,
    isBlackBoxCommandRecord,
    type BlackBoxRallarCommandRecord,
    type BlackBoxRallarInputIssue
} from '../decode-black-box-rallar-command-input.ts';

const FAULT_CARRIERS: readonly TransportFaultCarrier[] = ['ws', 'rtc'];
const FAULT_CONTROL_TYPES: readonly NonNullable<TransportFaultMatch['controlType']>[] = ['ack', 'nack', 'repair'];

const FAULT_NAMED_ACTIONS = ['drop', 'not-ready', 'backpressure'] as const;
const FAULT_RTC_ACTIONS: readonly ScriptedTransportFault['action'][] = ['drop', 'backpressure'];

const PRODUCT_SOCKET_ACTIONS = ['close', 'reopen', 'receive-all'] as const;

/**
 * The RTC data channel treats a delay decision as pass and has no submission readiness port, so arming
 * either there would be inert. A seeded loss is a drop some frames meet, so `rtc` offers it; a jitter is a delay.
 */
const FAULT_RTC_ACTION_UNSUPPORTED_MESSAGE =
    'fault.inject.action must be "drop", "backpressure" or an object naming loss or rewrite on the rtc carrier.';

export function decodeBlackBoxRallarDeliveryHandleInput(
    value: unknown
): Either<BlackBoxRallarInputIssue, BlackBoxRallarDeliveryHandleInput> {
    if (!isBlackBoxCommandRecord(value)) {
        return toInputIssue('delivery handle input must be an object.');
    }
    const connection = decodeBlackBoxCommandString(value.connection);
    if (connection === undefined) {
        return toInputIssue('delivery handle connection is required.');
    }
    const handleId = decodeBlackBoxCommandString(value.handleId);
    return handleId === undefined
        ? toInputIssue('delivery handle handleId is required.')
        : Either.ofRight({ connection, handleId });
}

export function decodeBlackBoxRallarDeliveryObserveInput(
    value: unknown
): Either<BlackBoxRallarInputIssue, BlackBoxRallarDeliveryObserveInput> {
    if (!isBlackBoxCommandRecord(value)) {
        return toInputIssue('messages.observe input must be an object.');
    }
    return decodeBlackBoxRallarDeliveryHandleInput(value).flatMap(
        (issue) => Either.ofLeft(issue),
        (handle) => {
            const state = value.state;
            if (!isDeliveryStateList(state)) {
                return toInputIssue(
                    `messages.observe.state must list at least one of ${AL_DELIVERY_STATES.join(', ')}.`
                );
            }
            const timeoutMs = decodeBlackBoxCommandNumber(value.timeoutMs);
            return timeoutMs === undefined
                ? toInputIssue('messages.observe.timeoutMs is required.')
                : Either.ofRight({ ...handle, state, timeoutMs });
        }
    );
}

export function decodeBlackBoxRallarFaultInput(
    value: unknown
): Either<
    BlackBoxRallarInputIssue,
    ScriptedTransportFault | BlackBoxRallarRewriteFault | ScriptedStorageFault | BlackBoxRallarProductSocketFault
> {
    if (!isBlackBoxCommandRecord(value)) {
        return toInputIssue('fault.inject input must be an object.');
    }
    switch (value.carrier) {
        case 'storage':
            return decodeStorageFault(value);
        case 'product-socket':
            return decodeProductSocketFault(value);
        default:
            return decodeCarrierFault(value);
    }
}

/** A WS or RTC fault: a rewrite the fault names, judged by its one decoder, else any other transport fault. */
function decodeCarrierFault(
    value: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, ScriptedTransportFault | BlackBoxRallarRewriteFault> {
    return decodeAlmFaultRewrite(value).fold(
        (message) => toInputIssue(message),
        (rewrite) => rewrite === null ? decodeTransportFault(value) : decodeRewriteFault(value, rewrite)
    );
}

function decodeRewriteFault(
    value: BlackBoxRallarCommandRecord,
    rewrite: AlmFaultRewrite
): Either<BlackBoxRallarInputIssue, BlackBoxRallarRewriteFault> {
    const faultId = decodeBlackBoxCommandString(value.faultId);
    if (faultId === undefined) {
        return toInputIssue('fault.inject.faultId is required.');
    }
    return decodeFaultMatch(value.match).flatMap(
        (issue) => Either.ofLeft(issue),
        (match) =>
            decodeFaultRemaining(value.remaining).mapRight((remaining) => ({
                faultId,
                carrier: 'rtc',
                match,
                rewrite,
                remaining
            }))
    );
}

function decodeProductSocketFault(
    value: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, BlackBoxRallarProductSocketFault> {
    const faultId = decodeBlackBoxCommandString(value.faultId);
    if (faultId === undefined) {
        return toInputIssue('fault.inject.faultId is required.');
    }
    const action = decodeProductSocketAction(value.action);
    return action === undefined
        ? toInputIssue(
            'fault.inject.action must be close, reopen, receive-all or an object naming withholdReceived on the ' +
                'product-socket carrier.'
        )
        : Either.ofRight({ faultId, carrier: 'product-socket', action });
}

function decodeProductSocketAction(value: unknown): BlackBoxRallarProductSocketFault['action'] | undefined {
    if (!isBlackBoxCommandRecord(value)) {
        return PRODUCT_SOCKET_ACTIONS.find((candidate) => candidate === value);
    }
    const withholdReceived = decodeBlackBoxCommandString(value.withholdReceived);
    return withholdReceived === undefined ? undefined : { withholdReceived };
}

function decodeTransportFault(
    value: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, ScriptedTransportFault> {
    const carrier = value.carrier;
    if (!isFaultCarrier(carrier)) {
        return toInputIssue('fault.inject.carrier must be ws, rtc, storage or product-socket.');
    }
    return decodeFaultAction(value.action).flatMap(
        (issue) => Either.ofLeft(issue),
        (action) => {
            if (carrier === 'rtc' && !FAULT_RTC_ACTIONS.includes(action) && !Object.hasOwn(Object(action), 'loss')) {
                return toInputIssue(FAULT_RTC_ACTION_UNSUPPORTED_MESSAGE);
            }
            const faultId = decodeBlackBoxCommandString(value.faultId);
            if (faultId === undefined) {
                return toInputIssue('fault.inject.faultId is required.');
            }
            return decodeFaultMatch(value.match).flatMap(
                (issue) => Either.ofLeft(issue),
                (match) =>
                    decodeFaultRemaining(value.remaining).mapRight((remaining) => ({
                        faultId,
                        carrier,
                        match,
                        action,
                        remaining
                    }))
            );
        }
    );
}

function decodeStorageFault(
    value: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, ScriptedStorageFault> {
    const faultId = decodeBlackBoxCommandString(value.faultId);
    if (faultId === undefined) {
        return toInputIssue('fault.inject.faultId is required.');
    }
    return decodeStorageFaultAction(value.action).flatMap(
        (issue) => Either.ofLeft(issue),
        (action) =>
            decodeStorageFaultMatch(value.match).flatMap(
                (issue) => Either.ofLeft(issue),
                (match) =>
                    decodeFaultRemaining(value.remaining).mapRight((remaining) => ({
                        faultId,
                        carrier: 'storage',
                        match,
                        action,
                        remaining
                    }))
            )
    );
}

export function decodeBlackBoxRallarStorageCountersInput(
    value: unknown
): Either<BlackBoxRallarInputIssue, BlackBoxRallarStorageCountersInput> {
    if (value === undefined || value === null) {
        return Either.ofRight({ reset: false });
    }
    if (!isBlackBoxCommandRecord(value)) {
        return toInputIssue('storage.counters input must be an object.');
    }
    const reset = value.reset;
    return reset === undefined || typeof reset === 'boolean'
        ? Either.ofRight({ reset: reset === true })
        : toInputIssue('storage.counters.reset must be a boolean.');
}

function decodeFaultAction(value: unknown): Either<BlackBoxRallarInputIssue, ScriptedTransportFault['action']> {
    const named = FAULT_NAMED_ACTIONS.find((candidate) => candidate === value);
    if (named !== undefined) {
        return Either.ofRight(named);
    }
    return decodeSeededTransportFaultAction(value).flatMap(
        (issue) => toInputIssue(`fault.inject.action.${issue}.`),
        (seeded) => seeded === null ? decodeFaultDelayAction(value) : Either.ofRight(seeded)
    );
}

/** The `delayMs` of an action object that names one. */
function decodeFaultDelayMs(value: unknown): number | undefined {
    return isBlackBoxCommandRecord(value) ? decodeBlackBoxCommandNumber(value.delayMs) : undefined;
}

function decodeFaultDelayAction(value: unknown): Either<BlackBoxRallarInputIssue, ScriptedTransportFault['action']> {
    const delayMs = decodeFaultDelayMs(value);
    return delayMs === undefined
        ? toInputIssue(
            'fault.inject.action must be "drop", "not-ready", "backpressure" or an object naming delayMs, ' +
                'loss or jitter.'
        )
        : Either.ofRight({ delayMs });
}

function decodeStorageFaultAction(value: unknown): Either<BlackBoxRallarInputIssue, ScriptedStorageFault['action']> {
    if (value === 'fail' || value === 'quota') {
        return Either.ofRight(value);
    }
    const delayMs = decodeFaultDelayMs(value);
    return delayMs === undefined
        ? toInputIssue(
            'fault.inject.action must be "fail", "quota" or an object naming delayMs on the storage carrier.'
        )
        : Either.ofRight({ delayMs });
}

function decodeStorageFaultMatch(value: unknown): Either<BlackBoxRallarInputIssue, StorageFaultMatch> {
    if (!isBlackBoxCommandRecord(value)) {
        return toInputIssue('fault.inject.match must be an object.');
    }
    const owner = INDEXED_DB_OPERATION_OWNERS.find((candidate) => candidate === value.owner);
    if (owner === undefined) {
        return toInputIssue(
            `fault.inject.match.owner must be one of ${INDEXED_DB_OPERATION_OWNERS.join(', ')} on the storage carrier.`
        );
    }
    const kind = value.kind ?? undefined;
    const knownKind = INDEXED_DB_OPERATION_KINDS.find((candidate) => candidate === kind);
    if (kind !== undefined && knownKind === undefined) {
        return toInputIssue(`fault.inject.match.kind must be one of ${INDEXED_DB_OPERATION_KINDS.join(', ')}.`);
    }
    return Either.ofRight({ owner, kind: knownKind });
}

function decodeFaultRemaining(value: unknown): Either<BlackBoxRallarInputIssue, ScriptedTransportFault['remaining']> {
    if (value === 'until-cleared') {
        return Either.ofRight(value);
    }
    const numericInput = typeof value === 'string' ? decodeBlackBoxCommandString(value) : value;
    const remaining = decodeBlackBoxCommandNumber(numericInput);
    return remaining === undefined
        ? toInputIssue('fault.inject.remaining is required.')
        : Either.ofRight(remaining);
}

function decodeFaultMatch(value: unknown): Either<BlackBoxRallarInputIssue, TransportFaultMatch> {
    if (!isBlackBoxCommandRecord(value)) {
        return toInputIssue('fault.inject.match must be an object.');
    }
    const controlType = value.controlType ?? undefined;
    const knownControlType = FAULT_CONTROL_TYPES.find((candidate) => candidate === controlType);
    if (controlType !== undefined && knownControlType === undefined) {
        return toInputIssue('fault.inject.match.controlType must be ack, nack, or repair.');
    }
    return Either.ofRight({
        controlType: knownControlType,
        typeId: decodeBlackBoxCommandString(value.typeId),
        msgId: decodeBlackBoxCommandString(value.msgId)
    });
}

function isDeliveryStateList(value: unknown): value is readonly ALDeliveryState[] {
    return Array.isArray(value) && value.length > 0 &&
        value.every((entry) => AL_DELIVERY_STATES.some((state) => state === entry));
}

function isFaultCarrier(value: unknown): value is TransportFaultCarrier {
    return typeof value === 'string' && FAULT_CARRIERS.some((carrier) => carrier === value);
}

function toInputIssue<T>(message: string): Either<BlackBoxRallarInputIssue, T> {
    return Either.ofLeft({ message });
}
