import { expect, type Page } from '@playwright/test';

import { toBrowserWsClientALCheckpointRuntimeStoreId } from '@shared-web/browser/al-runtime/browser-al-checkpoint-store-ids.ts';
import {
    BROWSER_AL_RUNTIME_ENTRY_KEY_PREFIX,
    BROWSER_AL_RUNTIME_STORE_NAME,
    toBrowserALRuntimeDbName
} from '@shared-web/browser/al-runtime/browser-al-runtime-identity.ts';
import { defaultStateScope } from '@shared-web/browser/api/state-http-path.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import {
    toALOutboundAdmissionNamespace,
    toALOutboundOriginMessageKey
} from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { RELIC_TYPES } from '../../../packages/relic-hunters/mod.ts';
import { MarkedPageFrames } from '../marked-page-frames.ts';
import { roomBrowserTest } from '../room-browser-fixture.ts';
import { joinExpedition, registerRelicHunter, waitForExpeditionScene } from './relic-browser-room-workflow.ts';

const COMMAND_MARK = `"${RELIC_TYPES.command}"`;

interface CheckpointedReceipt {
    readonly expectedPeerIds: readonly string[];
    readonly ackedPeerIds: readonly string[];
}

roomBrowserTest(
    'a command the server never got is taken from the checkpoint and carried out once its page has reloaded',
    async ({ page: hunter }) => {
        roomBrowserTest.skip(process.env.RELIC_HUNTERS_FULL_STACK !== '1', 'Requires the paired Relic server.');
        const frames = await MarkedPageFrames.observe(hunter, { marks: [COMMAND_MARK], withheldMarks: [] });
        await registerRelicHunter(hunter, 'keeper');
        await hunter.getByRole('button', { name: 'New unlisted room', exact: true }).click();
        await waitForExpeditionScene(hunter);
        await joinExpedition(hunter);
        await frames.withholdEverySentOnWebSockets([COMMAND_MARK]);
        await hunter.locator('.lobby-begin-btn').click();
        await expect.poll(async () => (await readSentCommands(frames)).length).toBeGreaterThan(0);
        const command = (await readSentCommands(frames))[0]!;
        const { serverPeerId } = await (await hunter.request.get('/api/config')).json();
        await expect.poll(() => readCheckpointedReceipt(hunter, command))
            .toEqual({ expectedPeerIds: [serverPeerId], ackedPeerIds: [] });
        await expect(hunter.locator('.lobby-begin-btn')).toBeVisible();

        // The withholding ends with the page it was asked of.
        await hunter.reload();

        await expect(hunter.getByRole('button', { name: 'Submit Plan' })).toBeVisible();
        await expect.poll(() => readCheckpointedReceipt(hunter, command))
            .toEqual({ expectedPeerIds: [serverPeerId], ackedPeerIds: [serverPeerId] });
        // The reloaded page sent the stored message itself, and no other command.
        expect([...new Set((await readSentCommands(frames)).map(({ id }) => id.msgId))]).toEqual([command.id.msgId]);
    }
);

/** The Relic commands the page sent since it loaded, those kept from the server among them. */
async function readSentCommands(frames: MarkedPageFrames): Promise<readonly ALMessage[]> {
    return (await frames.read()).filter(({ direction }) => direction === 'sent')
        .flatMap(({ text }) => decodeALMessage(text).right ?? []);
}

/** What the browser's checkpoint holds of the command's receipt, for a page to come; undefined while it holds none. */
async function readCheckpointedReceipt(page: Page, { id }: ALMessage): Promise<CheckpointedReceipt | undefined> {
    const { sessionId }: AuthSession = JSON.parse(
        await page.evaluate(() => localStorage.getItem('auth.session') ?? '{}')
    );
    const checkpoint = toBrowserWsClientALCheckpointRuntimeStoreId(sessionId);
    const row = {
        database: toBrowserALRuntimeDbName(defaultStateScope()),
        store: BROWSER_AL_RUNTIME_STORE_NAME,
        key: toALOutboundOriginMessageKey({
            namespace: toALOutboundAdmissionNamespace(`${BROWSER_AL_RUNTIME_ENTRY_KEY_PREFIX}${checkpoint}`),
            row: 'pending-ack',
            originPeerId: id.senderId,
            msgId: id.msgId
        })
    };
    return await page.evaluate(async ({ database: name, store, key }) => {
        // Opening a database that is not there yet would create it, empty.
        if (!(await indexedDB.databases()).some((database) => database.name === name)) {
            return undefined;
        }
        const toResult = <T>(request: IDBRequest<T>): Promise<T> =>
            new Promise((resolve, reject) => {
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
        const database = await toResult(indexedDB.open(name));
        const stored = await toResult(database.transaction(store).objectStore(store).get(key));
        database.close();
        return stored && { expectedPeerIds: stored.value.expectedPeerIds, ackedPeerIds: stored.value.ackedPeerIds };
    }, row);
}
