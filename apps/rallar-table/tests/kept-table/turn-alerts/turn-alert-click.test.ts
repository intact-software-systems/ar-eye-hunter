import { expect, it } from 'vitest';

import {
    openTurnAlertClick,
    takeTurnAlertClick,
    TURN_ALERT_OPENED
} from '../../../src/kept-table/turn-alerts/turn-alert-click.ts';
import { scope as tableScope } from '../table-fixture.ts';

const scope = 'https://table.example/';
const message = {
    type: 'rallar-your-turn',
    room: { ...tableScope, groupId: 'table' },
    listId: 'table',
    moveNumber: 1,
    tag: 'a'.repeat(32)
} as const;

/** A browser with one open tab, whose cache holds texts by their address. */
function createBrowser() {
    const stored = new Map<string, string>();
    const told: string[] = [];
    const tab = {
        url: scope,
        postMessage: (signal: string) => told.push(signal),
        focus: async () => tab
    };
    return {
        told,
        scope,
        storage: {
            open: async () => ({
                match: async (key: RequestInfo | URL) => stored.has(String(key)) ? new Response(stored.get(String(key))) : undefined,
                put: async (key: RequestInfo | URL, value: Response) => void stored.set(String(key), await value.text()),
                delete: async (key: RequestInfo | URL) => stored.delete(String(key))
            })
        },
        windows: async () => [tab],
        openWindow: async (url: string) => {
            told.push(url);
            return null;
        }
    };
}

it('hands the table of a tap to one page, once', async () => {
    const browser = createBrowser();
    await openTurnAlertClick({ ...browser, message });
    expect(browser.told).toEqual([TURN_ALERT_OPENED]);
    const taken = await Promise.all([takeTurnAlertClick(browser.storage), takeTurnAlertClick(browser.storage)]);
    expect(taken.filter((groupId) => groupId !== undefined)).toEqual(['table']);
});

it('names the table in the address when the browser keeps nothing', async () => {
    const browser = createBrowser();
    await openTurnAlertClick({ ...browser, storage: undefined, message });
    expect(browser.told).toEqual([scope + '#turnAlert=table']);
});
