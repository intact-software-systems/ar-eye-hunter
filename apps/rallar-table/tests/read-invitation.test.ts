import { expect, it } from 'vitest';

import { readInvitation, readPrivateTableLink } from '../src/read-invitation.ts';

const base = new URL('https://table.test/');
const link = base.href + '?game=checkers#rallar-room?applicationId=rallar-table&workspaceId=default&groupId=abc&participation=player';

it('reads the same scoped player invitation for scans and manual entry', () => {
    expect(readInvitation(link, base)?.roomRef.groupId).toBe('abc');
    expect(readInvitation(link, base)?.game.id).toBe('checkers');
});

it('rejects ambiguous links, other origins, wrong scope, embedded codes and non-player entry', () => {
    for (
        const value of [
            'not a URL',
            link.replace('table.test', 'other.test'),
            link.replace('table.test', 'user@table.test'),
            link.replace('/?', '/other?'),
            link.replace('checkers', 'checkers&game=chess'),
            link.replace('checkers', 'checkers&joinCode=bad'),
            link.replace('checkers', 'unknown'),
            link.replace('default', 'another'),
            link.replace('rallar-table', 'another'),
            link.replace('player', 'spectator'),
            link.replace('rallar-room', 'rallar-session'),
            link + '&joinCode=bad',
            link + '&groupId=extra'
        ]
    ) {
        expect(readInvitation(value, base)).toBeUndefined();
    }
});

it('accepts private player links only for this Table origin and scope', () => {
    const privateLink = base.href + '#applicationId=rallar-table&workspaceId=default&groupId=abc&join=' + 'ab'.repeat(32);
    expect(readPrivateTableLink(privateLink, base)?.roomRef.groupId).toBe('abc');
    for (
        const invalid of [
            privateLink.replace('table.test', 'other.test'),
            privateLink.replace('rallar-table', 'cards'),
            privateLink.replace('join=', 'watch='),
            privateLink.replace('default', 'other'),
            privateLink + '&groupId=def',
            privateLink.slice(0, -1),
            link
        ]
    ) {
        expect(readPrivateTableLink(invalid, base)).toBeUndefined();
    }
});
