import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AL_WORK_CLAIM_HOLD_CEILING_MS } from '@shared/alm/work/al-work-claim-leases.ts';
import { ConnectionContext, InMemoryQueueBox, JsonWebSocketServer, newALRoute, newALUntargetedMessage } from '@shared/mod.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import { SimulatedWebSocket } from '../native-websocket-fixture.ts';
import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';

/** Longer than the hold ceiling, so every claim of the batch lapses while the held hand-over runs. */
const HELD_HAND_OVER_MS = AL_WORK_CLAIM_HOLD_CEILING_MS + 10_000;

/** Outlives the held batch and the lease after it, so the row claimed again is still deliverable. */
const MESSAGE_TTL_MS = 300_000;

beforeEach(() => {
    onTestFinished(() => {
        vi.useRealTimers();
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});

/**
 * The WS server's inbound lane runs on the same work loop as the browser's, with `AL_SESSION_NO_APP_HAND_OVERS`: no
 * record stops a second hand-over. A claim its batch completed early lapses at the hold ceiling while another claim of
 * the batch runs, and the row is claimed again once its lease ends.
 */
describe('WS server inbound batch held past the work loop hold ceiling', () => {
    it('hands an unordered message its batch already handed over to the server consumer once', async () => {
        const server = new JsonWebSocketServer();
        const socket = new SimulatedWebSocket('ws://test.invalid');
        await socket.open();
        attachTestWebSocket(server, new ConnectionContext({ id: 'session-1', socket }));
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new InMemoryQueueBox(),
            socket: server,
            readAuthenticatedConnectionScope: () => ({
                scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
                expiresAtEpochMs: Number.MAX_SAFE_INTEGER
            }),
            name: 'server-1'
        });
        onTestFinished(() => service.dispose());
        const [opener, left, right] = ['opener', 'left', 'right'].map(createMessage);
        const pair = new Set([left.id.msgId, right.id.msgId]);
        // The opener's hand-over is held until both rows are written, so the batch after it claims them together. Of
        // that pair, whichever the batch hands over first finishes early, and the one after it holds the batch.
        const openerHeld = Promise.withResolvers<void>();
        onTestFinished(() => openerHeld.resolve());
        const roles: { early?: string; held?: string; } = {};
        const handed: string[] = [];
        service.onAnyInboxMessageDo('hold-ceiling', {
            onMessage: async (message) => {
                const { msgId } = message.id;
                handed.push(msgId);
                if (msgId === opener.id.msgId) {
                    await openerHeld.promise;
                }
                if (pair.has(msgId) && roles.early === undefined) {
                    roles.early = msgId;
                }
                else if (pair.has(msgId) && roles.held === undefined) {
                    roles.held = msgId;
                    await new Promise((resolve) => setTimeout(resolve, HELD_HAND_OVER_MS));
                }
            }
        });

        const opening = socket.receive(JSON.stringify(opener));
        await vi.waitFor(() => expect(handed).toContain(opener.id.msgId));
        const received = [left, right].map((message) => socket.receive(JSON.stringify(message)));
        await vi.advanceTimersByTimeAsync(0);
        openerHeld.resolve();
        await vi.advanceTimersByTimeAsync(1_000);
        await Promise.all([opening, ...received]);
        await vi.advanceTimersByTimeAsync(HELD_HAND_OVER_MS + 1_000);
        await vi.advanceTimersByTimeAsync(AL_INBOUND_WORK_LEASE_MS + 30_000);

        const handedCount = (msgId: string | undefined) => handed.filter((handedId) => handedId === msgId).length;
        // The held claim outlives the ceiling inside its own run: it is handed over again, as D1117 accepted for a
        // handler slower than the ceiling. The defect is the claim that finished early.
        expect({ opener: handedCount(opener.id.msgId), early: handedCount(roles.early), held: handedCount(roles.held) })
            .toEqual({ opener: 1, early: 1, held: 2 });
    });
});

function createMessage(name: string): ALMessage {
    const msgId = `hold-ceiling-${name}`;
    const value = newALUntargetedMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'session-1',
        route: newALRoute('test.hold-ceiling', 'context-1', msgId),
        typeId: 'test.hold-ceiling.v1',
        resource: { value: msgId },
        options: { ttlMs: MESSAGE_TTL_MS }
    });
    return { ...value, id: { ...value.id, msgId } };
}
