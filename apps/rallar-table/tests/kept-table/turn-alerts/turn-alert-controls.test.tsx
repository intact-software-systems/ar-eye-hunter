// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
    enableRoomTurnAlerts,
    type RoomTurnAlerts
} from '@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts';

import { readAlertDevice } from '../../../src/install/alert-device.ts';
import { TurnAlertControls } from '../../../src/kept-table/turn-alerts/turn-alert-controls.tsx';
import { useTurnAlerts } from '../../../src/kept-table/turn-alerts/use-turn-alerts.ts';
import type { TableRoom } from '../../../src/table-room.ts';
import { checkers, scope } from '../table-fixture.ts';

vi.mock('../../../src/install/alert-device.ts', () => ({ readAlertDevice: vi.fn() }));
vi.mock('@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts', () => ({ enableRoomTurnAlerts: vi.fn() }));

const room: Partial<TableRoom['room']> = { roomRef: { ...scope, groupId: 'table' } };
const table: TableRoom = { game: checkers, room: room as TableRoom['room'], count: 2, creator: true };
let root: Root;
let container: HTMLElement;

beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('Notification', { permission: 'default' });
    vi.mocked(readAlertDevice).mockResolvedValue({ manager: {} as PushManager, subscribed: false, publicKey: 'key' });
    container = document.createElement('div');
    root = createRoot(container);
    await act(async () => root.render(<Controls />));
});

afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
});

function Controls() {
    return <TurnAlertControls alerts={useTurnAlerts(table)} isStarted={true} />;
}

/** Taps the button, and answers what the player reads after the server's or the browser's answer. */
async function turnOn(answer: RoomTurnAlerts.Enabled): Promise<string> {
    vi.mocked(enableRoomTurnAlerts).mockResolvedValue(answer);
    await act(async () => container.querySelector('button')!.click());
    return container.textContent!;
}

it('offers the button again, without a word, to a player who only closed the question', async () => {
    expect(await turnOn({ status: 'denied' })).toBe('Tell me when it’s my turn');
});

it('says what to do about too many devices', async () => {
    expect(await turnOn({ status: 'refused', code: 'too-many-devices' }))
        .toContain('This game already notifies eight of your devices.');
});

it('offers another try to a player whom the server does not see at the table', async () => {
    expect(await turnOn({ status: 'refused', code: 'not-present-player' })).toContain('try again');
});
