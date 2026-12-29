// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import { GameInvitations, InvitationPreview } from '@shared-react/temporary-game/game-invitations.tsx';

const roomRef = { applicationId: 'cards', workspaceId: 'default', groupId: 'game' };
const seat = { roomRef, sessionId: 'host', invitationSecret: 'a'.repeat(64), watchSecret: 'b'.repeat(64) };
const compareDeadline = vi.hoisted(() => vi.fn());

vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        rooms: { session: () => ({ snapshot: () => ({ group: { guestInvitation: { expiresAtEpochMs: 1500 } } }) }) },
        compareDeadline
    }
}));

it('explains discovery and the two different audiences before showing links or admitting visitors', () => {
    compareDeadline.mockReturnValue('before');
    const host = document.createElement('main');
    host.innerHTML = renderToStaticMarkup(createElement(GameInvitations, { seat }));
    expect(host.textContent).toMatch(/private.*discovery.*public listing.*unavailable/i);
    expect(host.textContent).toMatch(/removing.*watcher.*both links/i);

    for (const kind of ['join', 'watch'] as const) {
        const invitation = { kind, roomRef, secret: kind === 'join' ? seat.invitationSecret : seat.watchSecret };
        const preview = renderToStaticMarkup(createElement(InvitationPreview, { invitation }));
        const audience = kind === 'join' ? /anyone.*link.*name.*open seats.*request entry/i : /anyone.*link.*one read-only/i;
        expect(preview).toMatch(/private.*discovery/i);
        expect(preview).toMatch(audience);
        const sharing = host.querySelector('input[value*="' + kind + '="]')?.closest('details');
        expect(sharing?.textContent).toMatch(audience);
    }
});

it('keeps watcher removal available after both invitations expire without offering stale links or QR codes', () => {
    compareDeadline.mockReturnValue('at-or-after');
    const host = document.createElement('main');
    host.innerHTML = renderToStaticMarkup(createElement(GameInvitations, { seat }));
    expect(host.querySelector('input, img')).toBeNull();
    expect(host.textContent).toMatch(/expired/i);
    expect(host.querySelector('button')?.textContent).toBe('Remove watcher');
});
