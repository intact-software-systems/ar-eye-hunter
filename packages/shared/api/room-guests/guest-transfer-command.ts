import type { PlainJsonRecord, PlainJsonValue } from '../../repository/compare-plain-json.ts';
import { requirePositiveInteger, requireExactKeys } from '../exact-object-decoding.ts';

export type GuestTransferCommand =
    | { readonly action: 'issue-transfer'; readonly transferDigest: string; readonly windowMs: number }
    | { readonly action: 'redeem-transfer'; readonly transferDigest: string }
    | { readonly action: 'cancel-transfer' };

export function isGuestTransferCommand(action: PlainJsonValue | undefined): action is GuestTransferCommand['action'] {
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

export function decodeGuestTransferCommand(c: PlainJsonRecord, action: GuestTransferCommand['action']): GuestTransferCommand {
    switch (action) {
        case 'issue-transfer':
            requireExactKeys(c, ['action', 'windowMs', 'transferDigest'], 'Guest transfer');
            return { action, windowMs: decodeGuestTransferWindow(c.windowMs), transferDigest: decodeGuestTransferDigest(c.transferDigest) };
        case 'redeem-transfer':
            requireExactKeys(c, ['action', 'transferDigest'], 'Guest redemption');
            return { action, transferDigest: decodeGuestTransferDigest(c.transferDigest) };
        case 'cancel-transfer':
            requireExactKeys(c, ['action'], 'Guest transfer cancellation');
            return { action };
    }
}
