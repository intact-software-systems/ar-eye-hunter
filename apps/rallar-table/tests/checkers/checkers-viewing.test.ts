// @vitest-environment happy-dom
import { existsSync } from 'node:fs';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

import { CheckersCourt } from '../../src/checkers/checkers-court.tsx';
import viteConfig from '../../vite.config.ts';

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
    useTemporaryGameNavigation: () => ({ entry: {} }),
    SeatedGame: ({ children }: { readonly children: (seat: object) => ReactNode; }) => children({ roomRef: {} })
}));

it('lets the players of Checkers show their match on a page that the build makes', () => {
    renderToStaticMarkup(createElement(CheckersCourt));
    expect(shown.viewerPages).toHaveLength(1);
    const page = shown.viewerPages[0].slice(1) + '.html';
    expect(viteConfig.build?.rolldownOptions?.input).toContain(page);
    expect(existsSync(new URL('../../' + page, import.meta.url))).toBe(true);
});
