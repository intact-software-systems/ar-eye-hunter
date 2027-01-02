// @vitest-environment happy-dom
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import { HeartsEntry } from '../../../apps/rallar-cards/src/hearts-entry.tsx';
import viteConfig from '../../../apps/rallar-cards/vite.config.ts';

const shown = vi.hoisted(() => ({ viewerPages: [] as string[] }));
vi.mock('@shared-react/temporary-game/room-match-viewing.tsx', () => ({
    RoomMatchViewing: ({ viewerPage }: { readonly viewerPage: string; }) => {
        shown.viewerPages.push(viewerPage);
        return null;
    }
}));
vi.mock('@shared-react/temporary-game/use-room-match.ts', () => ({
    useRoomMatch: () => ({ view: { status: 'playing', isConnected: true, hasRead: true, isFull: true, seat: null, moves: [] }, reconnect: null, seatEnd: null })
}));
vi.mock('@shared-react/temporary-game/temporary-game.tsx', () => ({
    GuestEntry: ({ children }: { readonly children: (entry: object) => ReactNode; }) => children({}),
    SeatedGame: ({ children }: { readonly children: (seat: object) => ReactNode; }) => children({ roomRef: {} })
}));

it('lets the players of Hearts show their match on a page that the build makes', () => {
    renderToStaticMarkup(createElement(HeartsEntry));
    expect(shown.viewerPages).toHaveLength(1);
    const page = shown.viewerPages[0].slice(1) + '.html';
    expect(viteConfig.build?.rolldownOptions?.input).toContain(page);
    expect(existsSync(new URL('../../../apps/rallar-cards/' + page, import.meta.url))).toBe(true);
});
