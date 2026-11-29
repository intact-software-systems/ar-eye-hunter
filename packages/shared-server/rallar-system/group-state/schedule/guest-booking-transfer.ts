import { requireEpoch, requireExactKeys, requirePositiveInteger, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';

export type GuestBookingTransfer =
    | { readonly action: 'issue-transfer'; readonly transferDigest: string; readonly windowMs: number }
    | { readonly action: 'redeem-transfer'; readonly transferDigest: string }
    | { readonly action: 'cancel-transfer' };

export type PendingGuestBookingTransfer = {
    readonly principalId: string;
    readonly digest: string;
    readonly expiresAtEpochMs: number;
    readonly intentRevision: number;
};

export function isGuestBookingTransfer(action: unknown): action is GuestBookingTransfer['action'] {
    return action === 'issue-transfer' || action === 'redeem-transfer' || action === 'cancel-transfer';
}

export function requireGuestTransferWindow(value: unknown): number {
    requirePositiveInteger(value, 'Guest transfer window');
    if (typeof value !== 'number' || value > 86_400_000) throw new TypeError('Guest transfer window must fit within one day.');
    return value;
}

export function requireGuestTransferDigest(value: unknown): string {
    if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new TypeError('Invalid guest transfer digest.');
    return value;
}

export function decodePendingTransfers(value: unknown, reservedPrincipals: readonly string[]): PendingGuestBookingTransfer[] {
    if (!Array.isArray(value) || value.length === 0 || value.length > 64) throw new TypeError('Invalid pending reservation transfers.');
    const owners = new Set<string>();
    const digests = new Set<string>();
    return value.map(item => {
        const row = requireRecord(item, 'Pending reservation transfer');
        requireExactKeys(row, ['principalId', 'digest', 'expiresAtEpochMs', 'intentRevision'], 'Pending reservation transfer');
        requireString(row.principalId, 'Transfer principal');
        const digest = requireGuestTransferDigest(row.digest);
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
