import type { FriendAuthority } from '../private/private-table-rules.ts';

export interface Offer {
    readonly authority: FriendAuthority;
    readonly groupId: string;
    readonly owner: string;
    readonly gameId: string;
    readonly version: number;
    readonly expires: number;
}

export type OfferRequest =
    & {
        readonly principalId: string;
        readonly sessionId: string;
        readonly authorization: string;
    }
    & (
        | { readonly kind: 'list'; }
        | { readonly kind: 'send'; readonly groupId: string; readonly recipient: string; }
        | { readonly kind: 'accept' | 'decline' | 'cancel' | 'status'; readonly groupId: string; }
    );

export interface OfferResponse {
    readonly state: 'sent' | 'accepted' | 'declined' | 'expired' | 'cancelled' | 'unavailable';
    readonly offers: readonly Offer[];
}
