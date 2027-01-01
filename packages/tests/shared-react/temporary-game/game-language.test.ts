// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { AccountSignIn } from '@shared-react/game-publication/account-sign-in.tsx';
import { InvitationPreview } from '@shared-react/temporary-game/game-invitations.tsx';
import { GameMessagesContext } from '@shared-react/temporary-game/game-messages.ts';
import { gameTranslations } from '@shared-react/temporary-game/game-translations.ts';

const scope = { applicationId: 'game', workspaceId: 'default' };
const invitation = { kind: 'join' as const, roomRef: { ...scope, groupId: 'race' }, secret: 'a'.repeat(64) };
vi.mock('@shared-web/browser/rooms/entry/temporary-room-creation.ts', () => ({
    previewRoomGuestInvitation: async () => ({ displayName: 'Harbor', capacity: 4, availableSeats: 1 })
}));

it('updates a completed preview and sign-in controls without clearing typed account details', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('main');
    const root = createRoot(container);
    const screen = (language: keyof typeof gameTranslations) =>
        createElement(
            GameMessagesContext.Provider,
            { value: gameTranslations[language] },
            createElement(InvitationPreview, { invitation, publication: true }),
            createElement(AccountSignIn, { scope, baseUrl: 'https://example.org', children: () => null })
        );
    try {
        await act(async () => root.render(screen('en')));
        const username = container.querySelector('input')!;
        username.value = 'player';
        expect(container.textContent).toContain('Harbor · Open seats: 1');
        await act(async () => root.render(screen('nb')));
        expect(container.textContent).toContain('Harbor · 1 ledig plass');
        expect(container.querySelector('button')?.textContent).toBe('Logg inn');
        await act(async () => root.render(screen('ja')));
        expect(container.textContent).toContain('Harbor · 空席1名');
        expect(container.querySelector('button')?.textContent).toBe('ログイン');
        expect(container.querySelector('input')?.value).toBe('player');
    }
    finally {
        await act(() => root.unmount());
        vi.unstubAllGlobals();
    }
});
