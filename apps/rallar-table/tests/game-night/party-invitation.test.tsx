// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { EventInvitations } from '@shared-web/browser/rooms/events/event-invitations.ts';
import type { EventInvitationView } from '@shared/api/room-events/event-invitation.ts';

import { PartyInvitation } from '../../src/game-night/gathering/party-invitation.tsx';
import { scope } from '../../src/table-participants.ts';

const source = { ...scope, groupId: 'party' };
const lobby = { ...scope, groupId: 'current' };
const invitation: EventInvitationView = {
    lobby,
    invitationId: 'a'.repeat(64),
    status: 'pending',
    side: 'sender',
    leader: true,
    title: 'Waypoints · Alex',
    available: 5,
    placesNeeded: 4,
    observedAtEpochMs: 10,
    expiresAtEpochMs: 100,
    counterpart: null,
    matchingCode: null,
    admitted: true
};

afterEach(() => vi.restoreAllMocks());

function showInvitation(view: EventInvitationView) {
    vi.spyOn(EventInvitations.prototype, 'getState').mockReturnValue({
        view,
        busy: false,
        error: null,
        retryPending: false
    });
}

it.each([
    ['checkers', 'Checkers'],
    ['black-hole', 'Black Hole'],
    ['four-in-a-row', 'Four in a Row'],
    ['hex', 'Hex'],
    ['reversi', 'Reversi'],
    ['battleship', 'Battleship']
])(
    'offers only the agreed activity to the recipient even with a misleading title for %s',
    (activity, name) => {
        showInvitation({ ...invitation, matchedActivity: activity, side: 'recipient', admitted: false });
        const html = renderToStaticMarkup(<PartyInvitation source={source} host pairingSecret={undefined} openNight={() => {}} />);
        expect(html).toContain(name);
        expect(html).not.toContain('Waypoints');
        expect(html).toContain('Accept invitation');
    }
);

it('keeps invitation controls with their own lobby when the same party later hosts another', () => {
    showInvitation(invitation);
    const stale = renderToStaticMarkup(<PartyInvitation source={source} lobby={{ ...lobby, groupId: 'earlier' }} opposing />);
    expect(stale).not.toContain('Revoke invitation');
    expect(stale).not.toContain('Waypoints');
    const current = renderToStaticMarkup(<PartyInvitation source={source} lobby={lobby} opposing={false} />);
    expect(current).toContain('Revoke invitation');
    expect(current).toContain('Waypoints');
});

it('lets the recipient decline an unsupported activity without accepting it as a private game', () => {
    showInvitation({ ...invitation, matchedActivity: 'hex-blitz', side: 'recipient', admitted: false });
    const html = renderToStaticMarkup(<PartyInvitation source={source} host pairingSecret={undefined} openNight={() => {}} />);
    expect(html).not.toContain('Accept invitation');
    expect(html).toContain('Decline invitation');
});

it('allows a new private invitation when the same party revoked a previous lobby’s invitation', () => {
    showInvitation({ ...invitation, status: 'revoked' });
    const html = renderToStaticMarkup(<PartyInvitation source={source} lobby={{ ...lobby, groupId: 'later' }} opposing={false} />);
    expect(html).toContain('Invite another party');
    expect(html).not.toContain('Invitation revoked');
});
