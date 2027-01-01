/** The server ends an invitation after 15 minutes, so a renewal that fails at first has 5 minutes to succeed. */
const INVITATION_RENEWAL_MS = 10 * 60_000;

interface InvitationDueInput {
    readonly invitation: { readonly verifier: string; readonly issuedAtEpochMs: number; };
    /** What the room holds: another device, or a reload at the wrong moment, can have replaced the host's own. */
    readonly roomVerifier: string | undefined;
    readonly nowEpochMs: number;
}

export function isInvitationDue({ invitation, roomVerifier, nowEpochMs }: InvitationDueInput): boolean {
    const ageMs = nowEpochMs - invitation.issuedAtEpochMs;
    return invitation.verifier !== roomVerifier || ageMs < 0 || ageMs >= INVITATION_RENEWAL_MS;
}
