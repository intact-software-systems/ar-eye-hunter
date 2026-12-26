import { expect, it } from 'vitest';

import {
    readGameNightInvitation,
    readInvitation,
    toGameNightLink
} from '../../src/read-invitation.ts';

const base = new URL('https://table.test/play/');
const invitationSecret = 'ab'.repeat(32);
const lobby = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'night' };
const link = base.href + '#rallar-event?applicationId=rallar-table&workspaceId=default&groupId=night&invite=' + invitationSecret;

it('shares only the scoped lobby and participant secret in the fragment', () => {
    expect(toGameNightLink({ lobby, invitationSecret }, base)).toBe(link);
    expect(readGameNightInvitation(link, base)).toEqual({ lobby, invitationSecret });
    expect(readInvitation(link, base)).toBeUndefined();
});

it('rejects malformed, ambiguous, foreign and wrongly scoped invitations', () => {
    for (
        const invalid of [
            'not a URL',
            link.replace('table.test', 'foreign.test'),
            link.replace('table.test', 'user@table.test'),
            link.replace('/play/', '/'),
            link.replace('#', '?game=checkers#'),
            link.replace('rallar-event', 'rallar-room'),
            link.replace('rallar-table', 'other'),
            link.replace('default', 'other'),
            link.replace('night', '../outside'),
            link.replace('night', ''),
            link.slice(0, -1),
            link + '&groupId=other',
            link + '&guestSecret=private'
        ]
    ) {
        expect(readGameNightInvitation(invalid, base)).toBeUndefined();
    }
});
