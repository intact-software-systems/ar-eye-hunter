import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { AL_DURABILITY_ALGOS } from '@shared/al-contracts/al-policy.ts';
import type { ALAckAlgo, ALOwnershipAlgo } from '@shared/al-contracts/al-policy.ts';
import { Either } from '@shared/resilience/Either.ts';

import type {
    BlackBoxRallarMessageReplayInput,
    BlackBoxRallarMessageReplayTarget,
    BlackBoxRallarMessageSendInput,
    BlackBoxRallarMessageSnapshotFloor
} from '../black-box-rallar-operation-contracts.ts';
import {
    decodeBlackBoxCommandNumber,
    decodeBlackBoxCommandRouting,
    decodeBlackBoxCommandString,
    isBlackBoxCommandRecord,
    isBlackBoxRallarInputIssue,
    isRallarMessagePayload,
    type BlackBoxRallarCommandRecord,
    type BlackBoxRallarInputIssue
} from '../decode-black-box-rallar-command-input.ts';
import { decodeBlackBoxRallarMessageAudience } from './decode-black-box-rallar-message-audience.ts';
import {
    decodeBlackBoxRallarMessageChannel,
    type BlackBoxRallarMessageChannel
} from './decode-black-box-rallar-message-channel.ts';

type MessageSendIdentity = Pick<
    BlackBoxRallarMessageSendInput,
    'timeoutMs' | 'connection' | 'carrier' | 'typeId' | 'handleId'
>;

type MessageSendOptions = Pick<
    BlackBoxRallarMessageSendInput,
    'roomRef' | 'scope' | 'reliability' | 'ack' | 'durability' | 'onStorageUnavailable' | 'minSnapshotVersion' | 'qos'
>;

type MessageSendGuarantees = Pick<
    BlackBoxRallarMessageSendInput,
    'reliability' | 'durability' | 'onStorageUnavailable'
>;

/** Everything an ordinary send names but the channel it opens and what the harness observes of it. */
type MessageSendFields = Omit<BlackBoxRallarMessageSendInput, keyof BlackBoxRallarMessageChannel | 'observe'>;

const MESSAGE_CARRIERS: readonly BlackBoxRallarMessageSendInput['carrier'][] = ['ws', 'rtc', 'rtc-with-ws-fallback'];
const MESSAGE_SCOPES: readonly NonNullable<BlackBoxRallarMessageSendInput['scope']>[] = ['room', 'world', 'principal'];
const MESSAGE_RELIABILITIES: readonly NonNullable<BlackBoxRallarMessageSendInput['reliability']>[] = [
    'fast',
    'best-effort',
    'at-least-once'
];
const QOS_ACK_ALGOS: readonly ALAckAlgo[] = ['none', 'hop', 'subtree', 'receiver'];
const MESSAGE_OWNERSHIPS: readonly ALOwnershipAlgo[] = ['shared', 'exclusive'];
const ON_STORAGE_UNAVAILABLE: readonly NonNullable<BlackBoxRallarMessageSendInput['onStorageUnavailable']>[] = [
    'refuse',
    'volatile'
];
const REPLAY_CARRIERS: readonly ALDeliveryCarrier[] = ['ws', 'rtc'];
const MESSAGE_SEND_OBSERVATIONS: readonly NonNullable<BlackBoxRallarMessageSendInput['observe']>[] = ['call-refused'];
/** Every field an ordinary send names and a replay does not: the replayed envelope already fixes them all. */
const REPLAY_REFUSED_FIELDS = [
    'carrier',
    'typeId',
    'topicId',
    'payload',
    'purpose',
    'publication',
    'roomRef',
    'scope',
    'principalId',
    'recipientPeers',
    'exceptPeers',
    'recipientPrincipalIds',
    'ownership',
    'resourceId',
    'reliability',
    'ack',
    'durability',
    'onStorageUnavailable',
    'ttlMs',
    'orderingKey',
    'seq',
    'handleId',
    'minSnapshotVersion',
    'qos',
    'maxRepairs',
    'supersedenceKey',
    'toPeer',
    'observe'
] as const;

type MessageSendCommandInput = BlackBoxRallarMessageSendInput | BlackBoxRallarMessageReplayInput;

export function decodeBlackBoxRallarMessageSendInput(
    value: unknown
): Either<BlackBoxRallarInputIssue, MessageSendCommandInput> {
    if (!isBlackBoxCommandRecord(value)) {
        return Either.ofLeft({ message: 'messages.send input must be an object.' });
    }
    return value.replayOnCarrier === undefined ? decodeOrdinarySend(value) : decodeReplaySend(value);
}

function decodeReplaySend(
    record: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, BlackBoxRallarMessageReplayInput> {
    const named = REPLAY_REFUSED_FIELDS.filter((field) => record[field] !== undefined);
    if (named.length > 0) {
        return Either.ofLeft({
            message: `messages.send names ${named.join(', ')} beside replayOnCarrier; a replay names only the handle ` +
                'and its carrier.'
        });
    }
    const timeoutMs = decodeBlackBoxCommandNumber(record.timeoutMs);
    const connection = decodeBlackBoxCommandString(record.connection);
    if (timeoutMs === undefined || connection === undefined) {
        return Either.ofLeft({ message: 'messages.send replay requires timeoutMs and connection.' });
    }
    return decodeMessageReplayTarget(record.replayOnCarrier).mapRight((replayOnCarrier) => ({
        timeoutMs,
        connection,
        replayOnCarrier
    }));
}

function decodeOrdinarySend(
    value: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, BlackBoxRallarMessageSendInput> {
    const observe = decodeKnownSendOption(value.observe, MESSAGE_SEND_OBSERVATIONS, 'observe must be call-refused');
    if (isBlackBoxRallarInputIssue(observe)) {
        return Either.ofLeft(observe);
    }
    return decodeBlackBoxRallarMessageChannel(value).flatMap(
        (issue) => Either.ofLeft(issue),
        (channel) => decodeMessageSendFields(value).mapRight((fields) => ({ ...fields, ...channel, observe }))
    );
}

function decodeMessageSendFields(
    value: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, MessageSendFields> {
    const payload = value.payload;
    if (!('payload' in value) || !isRallarMessagePayload(payload)) {
        return Either.ofLeft({ message: 'messages.send.payload is required.' });
    }
    const ownership = decodeKnownSendOption(
        value.ownership,
        MESSAGE_OWNERSHIPS,
        'ownership must be shared or exclusive'
    );
    if (isBlackBoxRallarInputIssue(ownership)) {
        return Either.ofLeft(ownership);
    }
    return decodeBlackBoxRallarMessageAudience(value).flatMap(
        (issue) => Either.ofLeft(issue),
        (peer) =>
            decodeMessageSendIdentity(value).flatMap(
                (issue) => Either.ofLeft(issue),
                (identity) =>
                    decodeMessageSendOptions(value).mapRight((options) => ({
                        ...identity,
                        ...options,
                        ...peer,
                        payload,
                        ownership,
                        resourceId: decodeBlackBoxCommandString(value.resourceId),
                        topicId: decodeBlackBoxCommandString(value.topicId),
                        ttlMs: decodeBlackBoxCommandNumber(value.ttlMs),
                        orderingKey: decodeBlackBoxCommandString(value.orderingKey),
                        seq: decodeBlackBoxCommandNumber(value.seq),
                        maxRepairs: decodeBlackBoxCommandNumber(value.maxRepairs),
                        supersedenceKey: decodeBlackBoxCommandString(value.supersedenceKey)
                    }))
            )
    );
}

function decodeMessageSendIdentity(
    record: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, MessageSendIdentity> {
    const timeoutMs = decodeBlackBoxCommandNumber(record.timeoutMs);
    if (timeoutMs === undefined) {
        return Either.ofLeft({ message: 'messages.send.timeoutMs is required.' });
    }
    const connection = decodeBlackBoxCommandString(record.connection);
    if (connection === undefined) {
        return Either.ofLeft({ message: 'messages.send.connection is required.' });
    }
    const carrier = MESSAGE_CARRIERS.find((candidate) => candidate === record.carrier);
    if (carrier === undefined) {
        return Either.ofLeft({ message: 'messages.send.carrier must be ws, rtc, or rtc-with-ws-fallback.' });
    }
    const typeId = decodeBlackBoxCommandString(record.typeId);
    if (typeId === undefined) {
        return Either.ofLeft({ message: 'messages.send.typeId is required.' });
    }
    const handleId = decodeBlackBoxCommandString(record.handleId);
    return handleId === undefined
        ? Either.ofLeft({ message: 'messages.send.handleId is required.' })
        : Either.ofRight({ timeoutMs, connection, carrier, typeId, handleId });
}

/** A null scope, reliability, durability or storage choice reads as absent, the way the recipe schema writes an unset option. */
function decodeMessageSendOptions(
    record: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, MessageSendOptions> {
    const scope = decodeKnownSendOption(record.scope, MESSAGE_SCOPES, 'scope must be room, world, or principal');
    const minSnapshotVersion = decodeMessageSnapshotFloor(record.minSnapshotVersion);
    const qos = decodeMessageQos(record.qos);
    return decodeBlackBoxCommandRouting(record).flatMap(
        (issue) => Either.ofLeft(issue),
        (routing) => {
            if (isBlackBoxRallarInputIssue(scope)) {
                return Either.ofLeft(scope);
            }
            return decodeMessageSendGuarantees(record).flatMap(
                (issue) => Either.ofLeft(issue),
                (guarantees) => {
                    if (isBlackBoxRallarInputIssue(minSnapshotVersion)) {
                        return Either.ofLeft(minSnapshotVersion);
                    }
                    return isBlackBoxRallarInputIssue(qos)
                        ? Either.ofLeft(qos)
                        : Either.ofRight({ ...routing, ...guarantees, scope, minSnapshotVersion, qos });
                }
            );
        }
    );
}

function decodeMessageSendGuarantees(
    record: BlackBoxRallarCommandRecord
): Either<BlackBoxRallarInputIssue, MessageSendGuarantees> {
    const reliability = decodeKnownSendOption(
        record.reliability,
        MESSAGE_RELIABILITIES,
        'reliability must be fast, best-effort or at-least-once'
    );
    const durability = decodeKnownSendOption(
        record.durability,
        AL_DURABILITY_ALGOS,
        'durability must be volatile, local-checkpoint, local-outbox or local-inbox'
    );
    const onStorageUnavailable = decodeKnownSendOption(
        record.onStorageUnavailable,
        ON_STORAGE_UNAVAILABLE,
        'onStorageUnavailable must be refuse or volatile'
    );
    if (isBlackBoxRallarInputIssue(reliability)) {
        return Either.ofLeft(reliability);
    }
    if (isBlackBoxRallarInputIssue(durability)) {
        return Either.ofLeft(durability);
    }
    return isBlackBoxRallarInputIssue(onStorageUnavailable)
        ? Either.ofLeft(onStorageUnavailable)
        : Either.ofRight({ reliability, durability, onStorageUnavailable });
}

function decodeKnownSendOption<T extends string>(
    value: unknown,
    allowed: readonly T[],
    rule: string
): T | BlackBoxRallarInputIssue | undefined {
    const known = allowed.find((candidate) => candidate === value);
    return value === undefined || value === null || known !== undefined ? known : { message: `messages.send.${rule}.` };
}

/** Absent, the send states no floor of its own. */
function decodeMessageSnapshotFloor(
    value: unknown
): BlackBoxRallarMessageSnapshotFloor | BlackBoxRallarInputIssue | undefined {
    if (value === undefined) {
        return undefined;
    }
    const floor = isBlackBoxCommandRecord(value) ? value : {};
    const keys = Object.keys(floor);
    const amount = floor.absolute ?? floor.aboveCurrentBy;
    if (keys.length !== 1 || typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1) {
        return {
            message: 'messages.send.minSnapshotVersion must name exactly one of absolute or aboveCurrentBy, as a ' +
                'positive integer.'
        };
    }
    return keys[0] === 'absolute' ? { absolute: amount } : { aboveCurrentBy: amount };
}

/** Absent, the product normalizes the QoS the delivery options imply. */
function decodeMessageQos(value: unknown): BlackBoxRallarMessageSendInput['qos'] | BlackBoxRallarInputIssue {
    if (value === undefined) {
        return undefined;
    }
    const qos = isBlackBoxCommandRecord(value) ? value : {};
    const ack = isBlackBoxCommandRecord(qos.ack) ? qos.ack : {};
    const algo = QOS_ACK_ALGOS.find((candidate) => candidate === ack.algo);
    if (Object.keys(qos).length !== 1 || Object.keys(ack).length !== 1 || algo === undefined) {
        return {
            message: 'messages.send.qos must name exactly ack, with an algo of none, hop, subtree or receiver.'
        };
    }
    return { ack: { algo } };
}

function decodeMessageReplayTarget(
    value: unknown
): Either<BlackBoxRallarInputIssue, BlackBoxRallarMessageReplayTarget> {
    const replay = isBlackBoxCommandRecord(value) ? value : {};
    const handleId = decodeBlackBoxCommandString(replay.handleId);
    const carrier = REPLAY_CARRIERS.find((candidate) => candidate === replay.carrier);
    return handleId === undefined || carrier === undefined
        ? Either.ofLeft({ message: 'messages.send.replayOnCarrier must name a handleId and a ws or rtc carrier.' })
        : Either.ofRight({ handleId, carrier });
}
