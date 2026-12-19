import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { assertRtcTopologyPublication } from '../../publication/decode-rtc-topology-publication.ts';
import type { RtcTopologyPublication } from '../../publication/rtc-topology-publication.ts';
import { assertRtcTopologyPublicationOutbox } from '../../publication/rtc-topology-ws-outbox-entry.ts';
import type {
    RtcTopologyDeliveryAppend,
    RtcTopologyDeliveryAppendInput,
    RtcTopologyDeliveryLogEntry,
    RtcTopologyDeliveryPublicationReadInput
} from './rtc-topology-delivery-contracts.ts';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const RETRYABLE_UNIQUE_CONSTRAINTS = new Set([
    'rtc_topology_delivery_log_pkey',
    'rtc_topology_delivery_log_publication_uq'
]);

export class RtcTopologyDeliveryCorruptionError extends Error {
    readonly code = 'rtc-topology-delivery-corruption';

    constructor(message: string) {
        super(message);
        this.name = 'RtcTopologyDeliveryCorruptionError';
    }
}

export type RtcTopologyDeliveryBoundaryNumber =
    | number
    | string
    | bigint
    | null
    | undefined;

interface RtcTopologyDeliveryDatabaseError extends Error {
    readonly code?: string;
    readonly severity?: string;
    readonly constraint_name?: string;
    readonly constraint?: string;
}

export function readRtcTopologyDeliverySafeInteger(
    value: RtcTopologyDeliveryBoundaryNumber,
    label: string
): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new TypeError(`${label} must be a non-negative safe integer`);
    }

    return value;
}

/** SQLSTATE 57014 also covers manual cancellation. Unrecognised server messages must fail closed. */
export function isRtcTopologyDeliveryStatementTimeout(error: unknown): boolean {
    if (!(error instanceof Error)) {
        return false;
    }
    const candidate: RtcTopologyDeliveryDatabaseError = error;
    return candidate.code === '57014' &&
        candidate.severity === 'ERROR' &&
        candidate.message === 'canceling statement due to statement timeout';
}

export function isRtcTopologyDeliveryRetryableConflict(error: Error): boolean {
    const candidate = error as RtcTopologyDeliveryDatabaseError;
    const constraint = candidate.constraint_name ?? candidate.constraint;
    return (
        candidate.code === '23505' &&
        typeof constraint === 'string' &&
        RETRYABLE_UNIQUE_CONSTRAINTS.has(constraint)
    );
}

/** A cursor insert read a publisher stream that maintenance retired before the insert's foreign-key check. */
export function isRtcTopologyReplayCursorPublisherRetired(error: Error): boolean {
    const candidate = error as RtcTopologyDeliveryDatabaseError;
    const constraint = candidate.constraint_name ?? candidate.constraint;
    return candidate.code === '23503' && constraint === 'rtc_topology_replay_cursor_publisher_fk';
}

export function computeRtcTopologyDeliveryAppend(
    publisherStreamId: string,
    publication: RtcTopologyPublication,
    outbox: readonly ResourceEntry[]
): RtcTopologyDeliveryAppend {
    assertRtcTopologyDeliveryStreamId(publisherStreamId);
    assertRtcTopologyPublication(publication, publication.groupRef);
    assertDeliveryGroupRef(publication);

    assertRtcTopologyPublicationOutbox(publication, outbox);

    const retainUntilEpochMs = readRtcTopologyDeliverySafeInteger(
        publication.expiresAtEpochMs,
        'RTC topology delivery retention timestamp'
    );
    return {
        publisherStreamId,
        groupRef: {
            applicationId: publication.groupRef.applicationId,
            workspaceId: publication.groupRef.workspaceId,
            groupId: publication.groupRef.groupId
        },
        publicationId: publication.publicationId,
        outboxKey: {
            topicId: outbox[0].key.topicId,
            resourceId: outbox[0].key.resourceId,
            contextId: outbox[0].key.contextId
        },
        retainUntilEpochMs,
        retainUntilIsoTimestamp: new Date(retainUntilEpochMs).toISOString()
    };
}

export function assertRtcTopologyDeliveryPublicationReadInput(
    input: RtcTopologyDeliveryPublicationReadInput
): void {
    assertNonEmpty(input.groupRef.applicationId, 'application ID');
    assertNonEmpty(input.groupRef.workspaceId, 'workspace ID');
    assertNonEmpty(input.groupRef.groupId, 'group ID');
    assertNonEmpty(input.publicationId, 'publication ID');
}

export function assertRtcTopologyDeliveryLogEntry(
    entry: RtcTopologyDeliveryLogEntry,
    expected: RtcTopologyDeliveryAppendInput
): void {
    if (
        entry.groupRef.applicationId !== expected.groupRef.applicationId ||
        entry.groupRef.workspaceId !== expected.groupRef.workspaceId ||
        entry.groupRef.groupId !== expected.groupRef.groupId ||
        entry.publicationId !== expected.publicationId ||
        entry.outboxKey.topicId !== expected.outboxKey.topicId ||
        entry.outboxKey.resourceId !== expected.outboxKey.resourceId ||
        entry.outboxKey.contextId !== expected.outboxKey.contextId ||
        entry.retainUntilEpochMs !== expected.retainUntilEpochMs
    ) {
        throw new RtcTopologyDeliveryCorruptionError(
            `RTC topology delivery publication ${expected.publicationId} has conflicting durable identity`
        );
    }
}

export function isRtcTopologyDeliveryStreamId(streamId: string): boolean {
    return UUID_PATTERN.test(streamId);
}

export function assertRtcTopologyDeliveryStreamId(streamId: string): void {
    if (!isRtcTopologyDeliveryStreamId(streamId)) {
        throw new TypeError('RTC topology publisher stream ID must be a UUID');
    }
}

function assertDeliveryGroupRef(publication: RtcTopologyPublication): void {
    const { applicationId, workspaceId, groupId } = publication.groupRef;
    if (
        typeof applicationId !== 'string' ||
        applicationId.trim().length === 0 ||
        typeof workspaceId !== 'string' ||
        workspaceId.trim().length === 0 ||
        typeof groupId !== 'string' ||
        groupId.trim().length === 0
    ) {
        throw new TypeError('RTC topology delivery group scope must be complete');
    }
}

function assertNonEmpty(value: string, label: string): void {
    if (value.trim().length === 0) {
        throw new TypeError(`RTC topology delivery ${label} must be non-empty`);
    }
}
