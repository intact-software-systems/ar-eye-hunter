import { assertGroupSessionChange } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { JsonWireValue, JsonWireObject } from '../../protocol/json-wire-identity.ts';
import { requireEpoch, requireExactKeys, requirePositiveInteger, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';

export type GuestBookingTransfer =
    | { readonly action: 'issue-transfer'; readonly transferDigest: string; readonly windowMs: number }
    | { readonly action: 'redeem-transfer'; readonly transferDigest: string }
    | { readonly action: 'cancel-transfer' };

export interface PendingGuestBookingTransfer {
    readonly principalId: string;
    readonly digest: string;
    readonly expiresAtEpochMs: number;
    readonly intentRevision: number;
}

export function isGuestBookingTransfer(action: JsonWireValue): action is GuestBookingTransfer['action'] {
    return action === 'issue-transfer' || action === 'redeem-transfer' || action === 'cancel-transfer';
}

export function decodeGuestTransferWindow(value: unknown): number {
    requirePositiveInteger(value, 'Guest transfer window');
    if (typeof value !== 'number' || value > 86_400_000) throw new TypeError('Guest transfer window must fit within one day.');
    return value;
}

export function decodeGuestTransferDigest(value: unknown): string {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new TypeError('Invalid guest transfer digest.');
    return value;
}

/** Internal transfers carry only digest and policy facts. Ordinary account requests retain their own action grammar. */
export function assertSessionMutationInput(input: JsonWireObject): void {
    if (!isGuestBookingTransfer(input.action)) {
        assertGroupSessionChange(input);
        if ('transferDigest' in input || 'windowMs' in input) throw new TypeError('Unexpected guest transfer fields.');
        return;
    }
    if (input.actorSessionId !== null || input.startsAtEpochMs !== null) {
        throw new TypeError('Guest transfers require a browser proof and preserve the schedule.');
    }
    requirePositiveInteger(input.expectedScheduleRevision, 'Expected schedule revision');
    if (input.action === 'issue-transfer') {
        decodeGuestTransferWindow(input.windowMs);
    } else if ('windowMs' in input) throw new TypeError('Only issuing a transfer sets its duration.');
    if (input.action === 'cancel-transfer') {
        if ('transferDigest' in input) throw new TypeError('Cancel the current transfer without a digest.');
    } else decodeGuestTransferDigest(input.transferDigest);
}

export function decodePendingTransfers(value: unknown, reservedPrincipals: readonly string[]): PendingGuestBookingTransfer[] {
    if (!Array.isArray(value) || value.length === 0 || value.length > 64) throw new TypeError('Invalid pending reservation transfers.');
    const owners = new Set<string>();
    const digests = new Set<string>();
    return value.map(item => {
        const row = requireRecord(item, 'Pending reservation transfer');
        requireExactKeys(row, ['principalId', 'digest', 'expiresAtEpochMs', 'intentRevision'], 'Pending reservation transfer');
        requireString(row.principalId, 'Transfer principal');
        const digest = decodeGuestTransferDigest(row.digest);
        if (!reservedPrincipals.includes(row.principalId) || owners.has(row.principalId) || digests.has(digest)) {
            throw new TypeError('Each pending code must identify a distinct current reservation.');
        }
        owners.add(row.principalId);
        digests.add(digest);
        requirePositiveInteger(row.expiresAtEpochMs, 'Transfer deadline');
        requireEpoch(row.intentRevision, 'Transfer interest revision');
        return { principalId: row.principalId, digest,
            expiresAtEpochMs: Number(row.expiresAtEpochMs), intentRevision: Number(row.intentRevision) };
    });
}
