import {
    requireEpoch,
    requireExactKeys,
    requirePositiveInteger,
    requireRecord,
    requireString
} from '@shared/api/exact-object-decoding.ts';
import { assertGroupSessionChange } from '@shared/api/group-sessions/group-session-schedule.ts';
import {
    decodeGuestTransferDigest,
    decodeGuestTransferWindow,
    isGuestTransferCommand
} from '@shared/api/room-guests/guest-transfer-command.ts';
import type { JsonWireObject } from '../../../protocol/json-wire-identity.ts';

export interface PendingGuestBookingTransfer {
    readonly principalId: string;
    readonly digest: string;
    readonly expiresAtEpochMs: number;
    readonly intentRevision: number;
}

/** Internal transfers carry only digest and policy facts. Ordinary account requests retain their own action grammar. */
export function assertSessionMutationInput(input: JsonWireObject): void {
    if (input.action === 'settle-waitlist') {
        requireExactKeys(input, [
            'actorPrincipalId',
            'actorSessionId',
            'reason',
            'action',
            'startsAtEpochMs',
            'expectedScheduleRevision',
            'dueAtEpochMs',
            'groupCreatedAtEpochMs',
            ...('lobbyActivationId' in input ? ['lobbyActivationId'] : [])
        ], 'Scheduled seat settlement');
        if (input.actorPrincipalId !== null || input.actorSessionId !== null || input.startsAtEpochMs !== null) {
            throw new TypeError('Scheduled settlement is server-owned.');
        }
        if ('lobbyActivationId' in input) requireString(input.lobbyActivationId,'Standby lobby activation');
        requirePositiveInteger(input.expectedScheduleRevision, 'Scheduled seat revision');
        requireEpoch(input.dueAtEpochMs, 'Scheduled seat deadline');
        requireEpoch(input.groupCreatedAtEpochMs, 'Scheduled group creation');
        return;
    }
    if ('lobbyActivationId' in input) throw new TypeError('A lobby deadline belongs to the seat worker.');
    if (!isGuestTransferCommand(input.action)) {
        assertGroupSessionChange(input);
        if ('transferDigest' in input || 'windowMs' in input) {
            throw new TypeError('Unexpected guest transfer fields.');
        }
        return;
    }
    if (input.actorSessionId !== null || input.startsAtEpochMs !== null) {
        throw new TypeError('Guest transfers require a browser proof and preserve the schedule.');
    }
    requirePositiveInteger(input.expectedScheduleRevision, 'Expected schedule revision');
    if (input.action === 'issue-transfer') {
        decodeGuestTransferWindow(input.windowMs);
    }
    else if ('windowMs' in input) {
        throw new TypeError('Only issuing a transfer sets its duration.');
    }
    if (input.action === 'cancel-transfer') {
        if ('transferDigest' in input) {
            throw new TypeError('Cancel the current transfer without a digest.');
        }
    }
    else {
        decodeGuestTransferDigest(input.transferDigest);
    }
}

export function decodePendingTransfers(
    value: unknown,
    reservedPrincipals: readonly string[]
): PendingGuestBookingTransfer[] {
    if (!Array.isArray(value) || value.length === 0 || value.length > reservedPrincipals.length) {
        throw new TypeError('Invalid pending reservation transfers.');
    }
    const owners = new Set<string>();
    const digests = new Set<string>();
    return value.map((item) => {
        const row = requireRecord(item, 'Pending reservation transfer');
        requireExactKeys(
            row,
            ['principalId', 'digest', 'expiresAtEpochMs', 'intentRevision'],
            'Pending reservation transfer'
        );
        requireString(row.principalId, 'Transfer principal');
        const digest = decodeGuestTransferDigest(row.digest);
        if (!reservedPrincipals.includes(row.principalId) || owners.has(row.principalId) || digests.has(digest)) {
            throw new TypeError('Each pending code must identify a distinct current reservation.');
        }
        owners.add(row.principalId);
        digests.add(digest);
        requirePositiveInteger(row.expiresAtEpochMs, 'Transfer deadline');
        requireEpoch(row.intentRevision, 'Transfer interest revision');
        return {
            principalId: row.principalId,
            digest,
            expiresAtEpochMs: Number(row.expiresAtEpochMs),
            intentRevision: Number(row.intentRevision)
        };
    });
}
