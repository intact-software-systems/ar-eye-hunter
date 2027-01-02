import { expect, it } from 'vitest';

import { toRoomViewingId, toRoomViewingLink, toViewerPage } from '@shared-react/room-viewing/room-viewing-link.ts';

const viewingId = '0b8c2f4e-6a1d-4c3b-9e7f-112233445566';

it('puts the id after # of the app’s page, and reads it back', () => {
    const link = toRoomViewingLink(toViewerPage('/watch', 'https://game.example/room?room=one#table'), viewingId);
    expect(link).toBe(`https://game.example/watch#${viewingId}`);
    expect(toRoomViewingId(link!)).toBe(viewingId);
});

it.each(['/watch?room=one', '/#/watch', ''])('takes no page for viewers with a query or a part after #, such as %j', (viewerPage) => {
    expect(() => toViewerPage(viewerPage, 'https://game.example/room?room=one')).toThrow(/^viewerPage must have neither a query nor a part after #$/u);
});

it.each(['', 'two words', 'a/b', 'a#b', 'a%20b', 'groupId=table', 'ä', 'x'.repeat(129)])('refuses %j both ways', (malformed) => {
    expect(toRoomViewingLink(new URL('https://game.example/watch'), malformed)).toBeUndefined();
    expect(toRoomViewingId(`https://game.example/watch#${malformed}`)).toBeUndefined();
});

it('reads no id from a page without one', () => {
    expect(toRoomViewingId('https://game.example/watch?id=' + viewingId)).toBeUndefined();
});
