import { expect, it } from 'vitest';

import { toRoomViewingId, toRoomViewingLink } from '@shared-react/room-viewing/room-viewing-link.ts';

const viewingId = '0b8c2f4e-6a1d-4c3b-9e7f-112233445566';

it('puts the id after # of the app’s page, leaves the page’s own query out, and reads it back', () => {
    const link = toRoomViewingLink('https://game.example/watch?room=table#old', viewingId);
    expect(link).toBe(`https://game.example/watch#${viewingId}`);
    expect(toRoomViewingId(link!)).toBe(viewingId);
});

it.each(['', 'two words', 'a/b', 'a#b', 'a%20b', 'groupId=table', 'ä', 'x'.repeat(129)])('refuses %j both ways', (malformed) => {
    expect(toRoomViewingLink('https://game.example/watch', malformed)).toBeUndefined();
    expect(toRoomViewingId(`https://game.example/watch#${malformed}`)).toBeUndefined();
});

it('reads no id from a page without one', () => {
    expect(toRoomViewingId('https://game.example/watch?id=' + viewingId)).toBeUndefined();
});
