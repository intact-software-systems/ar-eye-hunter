import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import '../../setup-browser-indexeddb.ts';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

import { createRoomSend, type EdgeRoomFrame } from '../../shared/alm/edge-delivery/edge-delivery-room-fixture.ts';
import { createSendingPage, type SendingPage } from './browser-message-edge-room-fixture.ts';
import { createSubscriptionsFixture, type SubscriptionsFixture } from './browser-rallar-message-subscriptions-fixture.ts';

const RECEIVERS = ['b', 'c', 'd', 'e'];

/** What the application of one receiving page heard, over both carriers. */
interface ReceivingApp {
    readonly tab: SubscriptionsFixture;
    readonly heard: string[];
}

function openReceivingApp(heard: string[]): ReceivingApp {
    const tab = createSubscriptionsFixture();
    for (const transport of ['rtc', 'ws'] as const) {
        tab.subscriptions.subscribe(transport, { typeId: 'chat.v1' }, (message) => void heard.push(message.raw.id.msgId));
    }
    return { tab, heard };
}

/** The room of `a`, whose saved sends the server brings to everybody they name, as the real one does. */
function openRoom(sendingSessionIds: readonly string[] | undefined) {
    const apps = new Map(RECEIVERS.map((id) => [id, openReceivingApp([])]));
    const page: SendingPage = createSendingPage({
        sendingSessionIds,
        savedSendsDbName: crypto.randomUUID(),
        onServerMessage: (message) => {
            for (const id of resolveALFrozenMulticastAudience(message.targets)!.recipientPeerIds) {
                void apps.get(id)!.tab.deliver(message);
            }
        }
    });
    const listen = (id: string): void => page.room.page(id).listen(async (message) => await apps.get(id)!.tab.deliverRtc(message));
    RECEIVERS.forEach(listen);
    /** The receiving page goes as well, and its tab forgets what it handed its application. */
    const reloadReceiver = async (id: string): Promise<void> => {
        await page.room.reload(id);
        apps.set(id, { ...openReceivingApp(apps.get(id)!.heard) });
        listen(id);
    };
    return { page, reloadReceiver, readHeard: () => RECEIVERS.map((id) => apps.get(id)!.heard.length) };
}

function createSavedSend(): ALMessage {
    return { ...createRoomSend('a', 'hello', 'receiver'), qos: { durability: { algo: 'local-checkpoint' } } };
}

function isMessageTo(ids: readonly string[]): (frame: EdgeRoomFrame) => boolean {
    return ({ toPeerId, message }) => ids.includes(toPeerId) && message.id.senderId === 'a';
}

describe.each([
    ['this way', undefined],
    ['today\'s way', []]
])('a saved room message with the server as its fallback whose sender reloads, over %s', (_name, sendingSessionIds) => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('reaches each application once over RTC, also one whose confirmation never came', async () => {
        const { page, readHeard } = openRoom(sendingSessionIds);
        page.room.loses = (frame) => isMessageTo(['d'])(frame) || frame.toPeerId === 'a';
        page.send(createSavedSend());
        await page.room.run(300, 100);
        expect(readHeard()).toEqual([1, 1, 0, 1]);

        const carriedCount = page.room.carried.length;
        await page.reload();
        page.room.loses = () => false;
        await page.room.run(4_000, 100);

        expect(page.room.carried.slice(carriedCount).some(isMessageTo(['c']))).toBe(true);
        expect(readHeard()).toEqual([1, 1, 1, 1]);
        expect(page.wsMessages).toEqual([]);
        expect(page.diagnostics).toMatchObject([{ kind: 'resumed-send-outcome', state: 'acknowledged' }]);
    });

    it('goes to the server once its time is over, and no application gets it twice', async () => {
        const { page, readHeard } = openRoom(sendingSessionIds);
        page.room.loses = isMessageTo(['d']);
        const message = createSavedSend();
        page.send(message);
        await page.room.run(1_200, 100);

        await page.reload();
        await page.room.run(5_000, 100);
        expect(page.wsMessages).toEqual([]);
        await page.room.run(3_000, 100);

        expect(page.wsMessages.map(({ id }) => id.msgId)).toEqual([message.id.msgId]);
        expect(readHeard()).toEqual([1, 1, 1, 1]);
    });

    it('keeps its handle when the same page connects again, and ends acknowledged by whom it goes on to', async () => {
        const { page } = openRoom(sendingSessionIds);
        page.room.loses = isMessageTo(['d']);
        const handle = page.send(createSavedSend());
        await page.room.run(300, 100);

        await page.reconnect();
        page.room.loses = () => false;
        await page.room.run(4_000, 100);

        expect(handle.lifecycle()).toMatchObject({ state: 'acknowledged', evidence: { admittedDurable: true } });
        expect(page.wsMessages).toEqual([]);
    });

    it('goes to the server when RTC is not ready again in time', async () => {
        const { page, readHeard } = openRoom(sendingSessionIds);
        page.room.loses = isMessageTo(['d']);
        page.send(createSavedSend());
        await page.room.run(1_200, 100);

        await page.reload({ openingPeerIds: ['b', 'c'] });
        await page.room.run(8_000, 100);

        expect(page.wsMessages).toHaveLength(1);
        expect(readHeard()).toEqual([1, 1, 1, 1]);
    });

    it('reaches an application again whose page reloaded as well, when the sender does not know that it had it', async () => {
        const { page, reloadReceiver, readHeard } = openRoom(sendingSessionIds);
        page.room.loses = (frame) => isMessageTo(['d'])(frame) || frame.fromPeerId === 'c';
        page.send(createSavedSend());
        await page.room.run(300, 100);

        await reloadReceiver('c');
        await page.reload();
        page.room.loses = () => false;
        await page.room.run(4_000, 100);

        expect(readHeard()).toEqual([1, 2, 1, 1]);
    });

    it('does not reach an application again whose page confirmed and reloaded as well, as long as RTC brings it', async () => {
        const { page, reloadReceiver, readHeard } = openRoom(sendingSessionIds);
        page.room.loses = isMessageTo(['d']);
        page.send(createSavedSend());
        await page.room.run(300, 100);

        await reloadReceiver('c');
        await page.reload();
        page.room.loses = () => false;
        await page.room.run(4_000, 100);

        expect(readHeard()).toEqual([1, 1, 1, 1]);
    });

    it('goes to the server no second time when the page reloads after it was handed over', async () => {
        const { page } = openRoom(sendingSessionIds);
        page.room.loses = isMessageTo(['d']);
        page.send(createSavedSend());
        await page.room.run(9_000, 100);
        expect(page.wsMessages).toHaveLength(1);

        const carriedCount = page.room.carried.length;
        await page.reload();
        await page.room.run(9_000, 100);

        expect(page.wsMessages).toHaveLength(1);
        expect(page.room.carried).toHaveLength(carriedCount);
    });
});
