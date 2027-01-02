// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { disableRoomTurnAlerts } from '@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts';

import { withdrawTurnAlerts } from '../../../src/kept-table/turn-alerts/withdraw-turn-alerts.ts';
import { tableData } from '../../../src/library/table-data.ts';

vi.mock('@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts', () => ({ disableRoomTurnAlerts: vi.fn() }));

let remembered: Map<string, string>;

beforeEach(() => {
    remembered = new Map([['first', 'ada'], ['lost', 'ada'], ['other', 'ben']]);
    const store: Partial<RallarDataStore<string>> = {
        getEntries: async () => [...remembered],
        delete: async (groupId) => remembered.delete(groupId)
    };
    vi.spyOn(tableData, 'open').mockResolvedValue(store as never);
    vi.spyOn(rallar, 'session').mockReturnValue({ clientId: 'ada' } as ReturnType<typeof rallar.session>);
    vi.stubGlobal('navigator', {
        serviceWorker: { getRegistration: async () => ({ pushManager: {}, getNotifications: async () => [] }) }
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('turns off what the signed-in player turned on, and keeps in mind what the server did not confirm', async () => {
    /** The tables for which the server still tells this device. */
    const telling = new Set(remembered.keys());
    vi.mocked(disableRoomTurnAlerts).mockImplementation(async (_, { groupId }) => {
        if (groupId === 'lost') {
            throw new Error('offline');
        }
        telling.delete(groupId);
        return { status: 'disabled' };
    });
    await withdrawTurnAlerts();
    expect([...telling]).toEqual(['lost', 'other']);
    expect([...remembered.keys()]).toEqual(['lost', 'other']);
});
