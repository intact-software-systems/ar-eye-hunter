// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import { catalogue } from '../src/catalogue.ts';
import { FriendLobby } from '../src/friend-lobby.tsx';
import { openPrivateTable } from '../src/private/open-private-table.ts';
import * as tableRoom from '../src/table-room.ts';

vi.mock('../src/private/open-private-table.ts', () => ({ openPrivateTable: vi.fn() }));
vi.mock('../src/opponents/opponents.ts', () => ({
    opponents: async () => ({ getEntries: async () => [['friend', 'Ada']] })
}));
vi.mock('../src/opponents/request-offer.ts', () => ({
    requestOffer: async () => ({ state: 'sent', offers: [] })
}));

let container: HTMLElement;
let root: Root;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('navigator', {
        locks: {
            request: async (_name: string, _options: object, hold: (lock: object) => Promise<void>) => hold({})
        }
    });
    vi.spyOn(tableRoom, 'startAccount').mockResolvedValue('Alice');
    vi.spyOn(rallar.rooms, 'createAndSwitch').mockRejectedValue(new Error('Offline'));
    vi.mocked(openPrivateTable).mockRejectedValue(new Error('Offline'));
    container = document.createElement('div');
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function clickButton(name: string) {
    const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent === name);
    await act(async () => button!.click());
}

it('offers the server for both account and private classics and honors a Host selection', async () => {
    const chess = catalogue.find((game) => game.id === 'chess');
    await act(async () => root.render(<FriendLobby game={chess} link="" leave={() => {}} />));
    const referee = container.querySelector('select')!;
    expect(referee.value).toBe('server');
    expect(container.textContent).toContain('Server referee');
    await clickButton('Create table');
    expect(rallar.rooms.createAndSwitch).toHaveBeenCalledWith(expect.objectContaining({
        metadata: { gameId: 'chess', rulesVersion: 'server-v1', playerCount: 2 }
    }));
    await clickButton('Host private table');
    expect(openPrivateTable).toHaveBeenCalledWith(
        { kind: 'host', displayName: 'Chess · Server', capacity: 2 },
        expect.any(AbortSignal)
    );

    await act(async () => {
        referee.value = 'host';
        referee.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('Hosted by a player');
    await clickButton('Create table');
    expect(rallar.rooms.createAndSwitch).toHaveBeenCalledWith(expect.objectContaining({
        metadata: { gameId: 'chess', rulesVersion: 1, playerCount: 2 }
    }));
});

it.each(['Create QR table', 'Invite Ada'])('defaults to Server for a saved opponent via %s', async (button) => {
    await act(async () => root.render(<FriendLobby friends link="" leave={() => {}} />));
    await clickButton(button);
    expect(rallar.rooms.createAndSwitch).toHaveBeenCalledWith(expect.objectContaining({
        metadata: { gameId: 'checkers', rulesVersion: 'server-v1', playerCount: 2 }
    }));
});
