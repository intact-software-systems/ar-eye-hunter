import {
    requireEpoch,
    requireExactKeys,
    requirePositiveInteger,
    requireRecord
} from '@shared/api/exact-object-decoding.ts';
import { decodeGroupMoveClaim, moveIdentifier, type GroupMoveClaim } from '@shared/api/mutation/decode-group-move.ts';
import { GROUP_MOVE_MAX_SESSIONS, type GroupMove } from '@shared/api/mutation/group-move.ts';
import { toAppQueueKey } from '@shared/queuebox/AppQueueIdentity.ts';
import type { Key } from '@shared/queuebox/ResourceEntry.ts';
import { computeSha256CanonicalJson } from '../../protocol/compute-sha256-canonical-json.ts';
import { groupStateGroupStorageKey } from '../persistence/aggregate/group-aggregate-storage-keys.ts';

export const GROUP_MOVE_DEADLINE_TOPIC = 'group-move.deadline';

export interface GroupMoveProposalDeadline extends GroupMoveClaim {
    readonly expiresAtEpochMs: number;
}

export interface GroupMoveHistoryDeadline extends GroupMoveClaim {
    readonly kind: 'terminal-retention';
    readonly moveCreatedAtEpochMs: number;
    readonly completedAtEpochMs: number;
    readonly dueAtEpochMs: number;
    readonly principalIds: readonly string[];
}

/** A pinned participant's presence generation ended; due at its row's creation stamp, the attempt clock of the presence command that wrote it. */
export interface GroupMoveDepartureDeadline extends GroupMoveClaim {
    readonly kind: 'participant-departure';
    readonly sessionId: string;
    readonly generationId: string;
    readonly generationVersion: number;
    readonly departedAtEpochMs: number;
}

export type GroupMoveDeadline = GroupMoveProposalDeadline | GroupMoveHistoryDeadline | GroupMoveDepartureDeadline;

export function decodeGroupMoveDeadline(value: unknown): GroupMoveDeadline {
    const record = requireRecord(value, 'Group move deadline');
    const claim = decodeGroupMoveClaim({ source: record.source, moveId: record.moveId });
    if (!Object.hasOwn(record, 'kind')) {
        return decodeProposalDeadline(value, claim);
    }
    return record.kind === 'participant-departure'
        ? decodeDepartureDeadline(value, claim)
        : decodeHistoryDeadline(value, claim);
}

function decodeProposalDeadline(value: unknown, claim: GroupMoveClaim): GroupMoveProposalDeadline {
    const record = requireRecord(value, 'Group move proposal deadline');
    requireExactKeys(record, ['source', 'moveId', 'expiresAtEpochMs'], 'Group move proposal deadline');
    requireEpoch(record.expiresAtEpochMs, 'Move proposal expiry');
    if (record.expiresAtEpochMs === 0) {
        throw new TypeError('Move proposal expiry must be positive');
    }
    return { ...claim, expiresAtEpochMs: record.expiresAtEpochMs };
}

function decodeHistoryDeadline(value: unknown, claim: GroupMoveClaim): GroupMoveHistoryDeadline {
    const record = requireRecord(value, 'Group move history deadline');
    requireExactKeys(record, [
        'kind',
        'source',
        'moveId',
        'moveCreatedAtEpochMs',
        'dueAtEpochMs',
        'completedAtEpochMs',
        'principalIds'
    ], 'Group move history deadline');
    const { moveCreatedAtEpochMs, dueAtEpochMs } = record;
    requireEpoch(moveCreatedAtEpochMs, 'Move creation');
    requireEpoch(dueAtEpochMs, 'Move deadline');
    const { completedAtEpochMs } = record;
    requireEpoch(completedAtEpochMs, 'Terminal move completion');
    if (
        record.kind !== 'terminal-retention' || completedAtEpochMs < moveCreatedAtEpochMs ||
        dueAtEpochMs <= completedAtEpochMs ||
        !Array.isArray(record.principalIds) || record.principalIds.length < 1 ||
        record.principalIds.length > GROUP_MOVE_MAX_SESSIONS
    ) {
        throw new TypeError('Move history deadline has invalid lifetime or cohort');
    }
    const principalIds = record.principalIds.map(moveIdentifier);
    if (principalIds.some((principalId, index) => index > 0 && principalIds[index - 1] >= principalId)) {
        throw new TypeError('Move history deadline requires sorted unique principals');
    }
    return {
        ...claim,
        kind: 'terminal-retention',
        moveCreatedAtEpochMs,
        completedAtEpochMs,
        dueAtEpochMs,
        principalIds
    };
}

function decodeDepartureDeadline(value: unknown, claim: GroupMoveClaim): GroupMoveDepartureDeadline {
    const record = requireRecord(value, 'Group move departure');
    requireExactKeys(record, [
        'kind',
        'source',
        'moveId',
        'sessionId',
        'generationId',
        'generationVersion',
        'departedAtEpochMs'
    ], 'Group move departure');
    const { generationVersion, departedAtEpochMs } = record;
    requireEpoch(generationVersion, 'Departed presence generation version');
    requirePositiveInteger(departedAtEpochMs, 'Move participant departure');
    return {
        ...claim,
        kind: 'participant-departure',
        sessionId: moveIdentifier(record.sessionId),
        generationId: moveIdentifier(record.generationId),
        generationVersion,
        departedAtEpochMs
    };
}

export function toGroupMoveDeadline(
    move: GroupMove,
    previousStatus: GroupMove['status'] | null,
    retentionMs: number
): GroupMoveDeadline | null {
    const identity = { source: move.source, moveId: move.moveId, moveCreatedAtEpochMs: move.createdAtEpochMs };
    if (previousStatus === null) {
        return decodeGroupMoveDeadline({
            source: move.source,
            moveId: move.moveId,
            expiresAtEpochMs: move.expiresAtEpochMs
        });
    }
    if (previousStatus === 'proposed' && move.completedAtEpochMs !== null) {
        return decodeGroupMoveDeadline({
            ...identity,
            kind: 'terminal-retention',
            completedAtEpochMs: move.completedAtEpochMs,
            dueAtEpochMs: move.completedAtEpochMs + retentionMs,
            principalIds: [...new Set(move.participants.map((participant) => participant.principalId))].sort()
        });
    }
    return null;
}

export function toGroupMoveDeadlineRoute(command: GroupMoveDeadline): Key {
    return toAppQueueKey({
        topicId: GROUP_MOVE_DEADLINE_TOPIC,
        resourceId: `gm-${computeSha256CanonicalJson(command).slice(7, 37)}`,
        contextId: groupStateGroupStorageKey(command.source)
    });
}

export function groupMoveDeadlineDueAt(command: GroupMoveDeadline): number {
    if (!('kind' in command)) {
        return command.expiresAtEpochMs;
    }
    return command.kind === 'terminal-retention' ? command.dueAtEpochMs : command.departedAtEpochMs;
}

/** A departure is due at its row's creation stamp; every other deadline lies after it. */
export function isGroupMoveDeadlineDueAgainstRowCreation(
    command: GroupMoveDeadline,
    createdAtEpochMs: number
): boolean {
    const dueAtEpochMs = groupMoveDeadlineDueAt(command);
    return 'kind' in command && command.kind === 'participant-departure'
        ? dueAtEpochMs === createdAtEpochMs
        : dueAtEpochMs > createdAtEpochMs;
}
