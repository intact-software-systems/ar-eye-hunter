import { describe, expect, it } from 'vitest';

import { isInvitationDue } from '../../../apps/rallar-stage/src/host/is-invitation-due.ts';
import { readStageLink, toStageLink } from '../../../apps/rallar-stage/src/show/stage-link.ts';

const MINUTE_MS = 60_000;
const invitation = { verifier: 'v1', issuedAtEpochMs: 1_000_000 };

describe('when the host issues a new invitation', () => {
    it('keeps the one the room holds for 10 of its 15 minutes', () => {
        expect(isInvitationDue({ invitation, roomVerifier: 'v1', nowEpochMs: 1_000_000 + 10 * MINUTE_MS - 1 }))
            .toBe(false);
        expect(isInvitationDue({ invitation, roomVerifier: 'v1', nowEpochMs: 1_000_000 + 10 * MINUTE_MS }))
            .toBe(true);
    });

    it('issues one when the room holds another one or none', () => {
        expect(isInvitationDue({ invitation, roomVerifier: 'v2', nowEpochMs: 1_000_001 })).toBe(true);
        expect(isInvitationDue({ invitation, roomVerifier: undefined, nowEpochMs: 1_000_001 })).toBe(true);
    });

    it('issues one when the clock of the computer was set back', () => {
        expect(isInvitationDue({ invitation, roomVerifier: 'v1', nowEpochMs: 999_999 })).toBe(true);
    });
});

describe('the links of a show', () => {
    const secret = 'a'.repeat(64);

    it('keeps the room and the invitation in the part of the address that no server receives', () => {
        const link = toStageLink('https://stage.example', { page: 'join', roomId: 'r 1', invitationSecret: secret });
        expect(link.pathname + link.search).toBe('/join');
        expect(readStageLink(link)).toEqual({ roomId: 'r 1', invitationSecret: secret });
    });

    it('goes on without the invitation once the guest is in', () => {
        const link = toStageLink('https://stage.example', { page: 'screen', roomId: 'r1', invitationSecret: undefined });
        expect(link.href).toBe('https://stage.example/screen#room=r1');
        expect(readStageLink(link)).toEqual({ roomId: 'r1', invitationSecret: undefined });
    });

    it('answers nothing for an address without a room', () => {
        expect(readStageLink(new URL('https://stage.example/join'))).toBeUndefined();
    });
});
