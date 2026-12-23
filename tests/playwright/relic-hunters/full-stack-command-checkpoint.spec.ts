import { expect, type Page } from '@playwright/test';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { RELIC_TYPES } from '../../../packages/relic-hunters/mod.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { joinExpedition, registerRelicHunter, waitForExpeditionScene } from './relic-browser-room-workflow.ts';

/** The Relic commands the page put on its WebSockets: those that got no further, and those the server was handed. */
interface RelicCommandFrames {
    readonly withheld: readonly ALMessage[];
    readonly handed: readonly ALMessage[];
    /** A socket opened from now on hands its commands to the server. One opened before never does. */
    handNewSockets(): void;
}

interface CheckpointedReceipt {
    readonly expectedPeerIds: readonly string[];
    readonly ackedPeerIds: readonly string[];
}

roomBrowserTest(
    'a command the server never got is taken from the checkpoint and carried out once its page has reloaded',
    async ({ page: hunter }) => {
        roomBrowserTest.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the paired Relic server.');
        const commands = await withholdRelicCommands(hunter);
        await registerRelicHunter(hunter, 'keeper');
        await hunter.getByRole('button', { name: 'New unlisted room', exact: true }).click();
        await waitForExpeditionScene(hunter);
        await joinExpedition(hunter);
        await hunter.locator('.lobby-begin-btn').click();
        await expect.poll(() => commands.withheld.length).toBeGreaterThan(0);
        const { msgId } = commands.withheld[0]!.id;
        const { serverPeerId } = await (await hunter.request.get('/api/config')).json();
        await expect.poll(() => readCheckpointedReceipt(hunter, msgId))
            .toEqual({ expectedPeerIds: [serverPeerId], ackedPeerIds: [] });
        await expect(hunter.locator('.lobby-begin-btn')).toBeVisible();

        commands.handNewSockets();
        await hunter.reload();

        await expect(hunter.getByRole('button', { name: 'Submit Plan' })).toBeVisible();
        await expect.poll(() => readCheckpointedReceipt(hunter, msgId))
            .toEqual({ expectedPeerIds: [serverPeerId], ackedPeerIds: [serverPeerId] });
        // The reloaded page sent the stored message itself, and no other command.
        expect([...new Set(commands.handed.map((command) => command.id.msgId))]).toEqual([msgId]);
    }
);

async function withholdRelicCommands(page: Page): Promise<RelicCommandFrames> {
    const withheld: ALMessage[] = [];
    const handed: ALMessage[] = [];
    let handsCommands = false;
    await page.routeWebSocket(/\/api\/ws\//, (socket) => {
        const server = socket.connectToServer();
        const commands = handsCommands ? handed : withheld;
        socket.onMessage((payload) => {
            const isCommand = String(payload).includes(`"${RELIC_TYPES.command}"`);
            if (isCommand) {
                commands.push(JSON.parse(String(payload)));
            }
            if (!isCommand || commands === handed) {
                server.send(payload);
            }
        });
    });
    return {
        withheld,
        handed,
        handNewSockets: () => {
            handsCommands = true;
        }
    };
}

/** What the browser's checkpoint holds of the message's receipt, for a page to come; undefined while it holds none. */
async function readCheckpointedReceipt(page: Page, msgId: string): Promise<CheckpointedReceipt | undefined> {
    return await page.evaluate(async (msgId) => {
        const toResult = <T>(request: IDBRequest<T>): Promise<T> =>
            new Promise((resolve, reject) => {
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        for (const { name } of await indexedDB.databases()) {
            const database = await toResult(indexedDB.open(name!));
            for (const store of database.objectStoreNames) {
                const rows = database.transaction(store).objectStore(store);
                const key = (await toResult(rows.getAllKeys())).find((candidate) =>
                    ['-checkpoint:', ':pending-ack:', msgId].every((part) => String(candidate).includes(part))
                );
                if (key !== undefined) {
                    const { value } = await toResult(database.transaction(store).objectStore(store).get(key));
                    database.close();
                    return { expectedPeerIds: value.expectedPeerIds, ackedPeerIds: value.ackedPeerIds };
                }
            }
            database.close();
        }
        return undefined;
    }, msgId);
}
