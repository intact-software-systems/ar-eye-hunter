import { expect, it } from 'vitest';

import { readTemporaryGameLink, toTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';

const scope = { applicationId: 'trivia', workspaceId: 'private' };
const roomRef = { ...scope, groupId: 'room' };
const page = 'https://game.example/play';
const secret = 'ab'.repeat(32);

it('keeps the invitation out of HTTP and rejects a foreign origin, game, workspace or ambiguous role', () => {
    const link = toTemporaryGameLink(page + '?debug=true#prior', roomRef, { kind: 'join', secret });
    expect(link.split('#')[0]).toBe(page);
    expect(readTemporaryGameLink(link, page, scope)).toEqual({ roomRef, kind: 'join', secret });
    expect(readTemporaryGameLink(link, 'https://foreign.example/play', scope)).toBeUndefined();
    expect(readTemporaryGameLink(link, page, { ...scope, applicationId: 'cards' })).toBeUndefined();
    expect(readTemporaryGameLink(link, page, { ...scope, workspaceId: 'other' })).toBeUndefined();
    expect(readTemporaryGameLink(link + '&watch=' + secret, page, scope)).toBeUndefined();
    expect(readTemporaryGameLink(link.slice(0, -1), page, scope)).toBeUndefined();
});
