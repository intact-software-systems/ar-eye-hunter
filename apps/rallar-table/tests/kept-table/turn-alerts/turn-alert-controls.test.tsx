// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import {
    enableRoomTurnAlerts,
    type RoomTurnAlerts
} from '@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts';

import { readAlertDevice } from '../../../src/install/alert-device.ts';
import { TurnAlertControls } from '../../../src/kept-table/turn-alerts/turn-alert-controls.tsx';
import { useTurnAlerts } from '../../../src/kept-table/turn-alerts/use-turn-alerts.ts';
import { tableData } from '../../../src/library/table-data.ts';
import type { TableRoom } from '../../../src/table-room.ts';
import { checkers, scope } from '../table-fixture.ts';

vi.mock('../../../src/install/alert-device.ts', () => ({ readAlertDevice: vi.fn() }));
vi.mock('@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts', () => ({ enableRoomTurnAlerts: vi.fn() }));

const turnOn = 'Tell me when it’s my turn';
const turnOff = 'Stop telling me';
const isOn = 'You get a notification when your friend has played. You can close this page or lock your phone.';
const room: Partial<TableRoom['room']> = { roomRef: { ...scope, groupId: 'table' } };
const table: TableRoom = { game: checkers, room: room as TableRoom['room'], count: 2, creator: true };
let root: Root;
let container: HTMLElement;
/** The tables whose player turned the notifications on, as this browser stored them. */
let remembered: Map<string, string>;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('Notification', { permission: 'default' });
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: 'ada' } as ReturnType<typeof rallar.session>);
    remembered = new Map();
    const store: Partial<RallarDataStore<string>> = {
        get: async (groupId) => remembered.get(groupId),
        set: async (groupId, principalId) => void remembered.set(groupId, principalId as string),
        delete: async (groupId) => remembered.delete(groupId)
    };
    vi.spyOn(tableData, 'open').mockResolvedValue(store as never);
    vi.mocked(readAlertDevice).mockResolvedValue({ manager: {} as PushManager, subscribed: false, publicKey: 'key' });
    vi.mocked(enableRoomTurnAlerts).mockReset();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function Controls() {
    return <TurnAlertControls alerts={useTurnAlerts(table)} />;
}

const open = () => act(async () => root.render(<Controls />));
const readButton = () => container.querySelector('button')?.textContent;

/** Opens the table on a device that told `owner` about its turns before. */
async function openRemembered(owner: string) {
    vi.stubGlobal('Notification', { permission: 'granted' });
    remembered.set('table', owner);
    await open();
}

/** Taps the button, and answers what the player reads after the server's or the browser's answer. */
async function tap(answer: RoomTurnAlerts.Enabled): Promise<string> {
    vi.mocked(enableRoomTurnAlerts).mockResolvedValue(answer);
    await act(async () => container.querySelector('button')!.click());
    return container.textContent!;
}

it('offers the button again, without a word, to a player who only closed the question', async () => {
    await open();
    expect(await tap({ status: 'denied' })).toBe(turnOn);
    expect(remembered.size).toBe(0);
});

it('says what to do about too many devices', async () => {
    await open();
    expect(await tap({ status: 'refused', code: 'too-many-devices' }))
        .toContain('This game already notifies eight of your devices.');
    expect(remembered.size).toBe(0);
});

it('keeps in mind what a lost answer can have turned on when the server then does not see the player', async () => {
    vi.mocked(enableRoomTurnAlerts).mockRejectedValue(new Error('offline'));
    await open();
    await act(async () => container.querySelector('button')!.click());
    expect(await tap({ status: 'refused', code: 'not-present-player' })).toContain('try again');
    expect([...remembered]).toEqual([['table', 'ada']]);
});

it('remembers the notifications before the server answers, because a lost answer can have turned them on', async () => {
    const answer = Promise.withResolvers<RoomTurnAlerts.Enabled>();
    vi.mocked(enableRoomTurnAlerts).mockReturnValue(answer.promise);
    await open();
    await act(async () => container.querySelector('button')!.click());
    expect([...remembered]).toEqual([['table', 'ada']]);
    await act(async () => answer.reject(new Error('offline')));
    expect(container.textContent).toContain('Could not turn notifications on.');
    expect([...remembered]).toEqual([['table', 'ada']]);
});

it('keeps one button and its focus while the server answers, and takes no second tap meanwhile', async () => {
    const answer = Promise.withResolvers<RoomTurnAlerts.Enabled>();
    vi.mocked(enableRoomTurnAlerts).mockReturnValue(answer.promise);
    await open();
    const button = container.querySelector('button')!;
    button.focus();
    await act(async () => button.click());
    expect([button.getAttribute('aria-disabled'), document.activeElement]).toEqual(['true', button]);
    await act(async () => button.click());
    await act(async () => answer.resolve({ status: 'enabled' }));
    expect([container.textContent, document.activeElement]).toEqual([isOn + turnOff, button]);
});

it('leaves the notifications off for a player when another account of this device turned the notifications on', async () => {
    vi.mocked(enableRoomTurnAlerts).mockResolvedValue({ status: 'enabled' });
    await openRemembered('ben');
    expect(readButton()).toBe(turnOn);
});

describe.each<[string, () => Promise<RoomTurnAlerts.Enabled>]>([
    ['the server cannot be reached', () => Promise.reject(new Error('offline'))],
    ['the server does not see the player yet', async () => ({ status: 'refused', code: 'not-present-player' })]
])('when %s as the table opens', (_, answer) => {
    beforeEach(() => void vi.mocked(enableRoomTurnAlerts).mockImplementation(answer));

    it('can still turn the notifications off', async () => {
        vi.mocked(readAlertDevice).mockResolvedValue({ manager: {} as PushManager, subscribed: true, publicKey: 'key' });
        await openRemembered('ada');
        expect(container.textContent).toBe(isOn + turnOff);
        expect(remembered.size).toBe(1);
    });

    it('offers another try in a browser that lost its address for notifications', async () => {
        await openRemembered('ada');
        expect(container.textContent).toBe('Could not turn notifications on. Check your connection and try again.' + turnOn);
        expect(remembered.size).toBe(1);
    });
});

it('offers nothing more once the player turned the notifications of a server without a key off', async () => {
    vi.mocked(readAlertDevice).mockResolvedValue({ manager: {} as PushManager, subscribed: true, publicKey: undefined });
    await openRemembered('ada');
    expect(readButton()).toBe(turnOff);
    await act(async () => container.querySelector('button')!.click());
    expect(container.textContent).toBe('');
});

it('says that the notifications are blocked when the permission went away outside', async () => {
    vi.mocked(enableRoomTurnAlerts).mockResolvedValue({ status: 'enabled' });
    await openRemembered('ada');
    expect(readButton()).toBe(turnOff);
    vi.stubGlobal('Notification', { permission: 'denied' });
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(container.textContent).toContain('Notifications are blocked for Rallar Table.');
});
