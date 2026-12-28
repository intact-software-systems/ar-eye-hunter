import { expect, it } from 'vitest';

import {
    readGameNightInvitation,
    readGameNightLink,
    readInvitation,
    readPairingSecret,
    toGameNightLink,
    toPairingLink,
    toTransferLink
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

it('locates a transfer form without giving away a transfer code or admitting a guest', () => {
    const transfer = base.href + '#rallar-event-transfer?applicationId=rallar-table&workspaceId=default&groupId=night';
    expect(toTransferLink(lobby, base)).toBe(transfer);
    expect(readGameNightLink(transfer, base)).toEqual({ lobby, invitationSecret: null });
    expect(readGameNightInvitation(transfer, base)).toBeUndefined();
    for (
        const invalid of [
            transfer + '&code=private',
            transfer + '&invite=' + invitationSecret,
            transfer.replace('default', 'other'),
            transfer.replace('table.test', 'elsewhere.test'),
            transfer + '&groupId=second',
            transfer.replace('night', '../outside')
        ]
    ) {
        expect(readGameNightLink(invalid, base)).toBeUndefined();
    }
});

it('pairs only from the scoped fragment, separately from a Game Night link', () => {
    const pair = toPairingLink(invitationSecret, base);
    expect(new URL(pair).search).toBe('');
    expect(readPairingSecret(pair, base)).toEqual(invitationSecret);
    expect(readGameNightInvitation(pair, base)).toBeUndefined();
    for (const invalid of [link, pair.replace('default', 'other'), pair.replace('table.test', 'elsewhere.test'), pair + '&pair=other', pair.slice(0, -1)]) {
        expect(readPairingSecret(invalid, base)).toBeUndefined();
    }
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
