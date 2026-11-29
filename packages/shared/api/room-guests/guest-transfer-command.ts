import { requirePositiveInteger } from '../exact-object-decoding.ts';

export type GuestTransferCommand =
    | { readonly action: 'issue-transfer'; readonly transferDigest: string; readonly windowMs: number }
    | { readonly action: 'redeem-transfer'; readonly transferDigest: string }
    | { readonly action: 'cancel-transfer' };

export function isGuestTransferCommand(action: unknown): action is GuestTransferCommand['action'] {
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

