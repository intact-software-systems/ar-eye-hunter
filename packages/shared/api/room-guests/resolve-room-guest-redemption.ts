/**
 * A guest-invitation redemption a browser keeps before it sends it, so a lost reply is retried with the same
 * request. The verifier binds it to the invitation it redeems.
 */
export interface RoomGuestRedemption {
    readonly invitationVerifier: string;
    readonly guestSecret: string;
    readonly requestId: string;
}

/**
 * The redemption to send: a stored one is retried only for the invitation it was made with, because the server keeps
 * each request id's first body and refuses the same id with another invitation as a conflict. A redemption for
 * another invitation takes the new request id and keeps the stored guest secret. Fields an app stores beside a
 * redemption come with the record that is chosen.
 */
export function resolveRoomGuestRedemption<T extends RoomGuestRedemption>(stored: T | undefined, candidate: T): T {
    if (stored === undefined) {
        return candidate;
    }
    if (stored.invitationVerifier === candidate.invitationVerifier) {
        return stored;
    }
    return { ...candidate, guestSecret: stored.guestSecret };
}
