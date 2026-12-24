import { describe, expect, it } from 'vitest';

import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';
import { createProcesses, SESSION } from './session-route-test-cluster.ts';

describe('the delivery of a unicast to a session\'s socket on this process (D1254)', () => {
    it('writes to the connection it holds, and counts nothing', async () => {
        const { a } = createProcesses();
        await a.connect(1);

        expect(a.decideDelivery()).toBe('write');
        expect(a.refusedDeliveries).toBe(0);
    });

    it('leaves a session it holds no open socket of to the process that does', async () => {
        const { a } = createProcesses();
        expect(a.handover.decideDelivery(undefined)).toBe('not-here');

        const socket = await a.connect(1);
        socket!.close();

        expect(a.decideDelivery()).toBe('not-here');
        expect(a.refusedDeliveries).toBe(0);
    });

    it('leaves a socket here that is not the connection it holds for the session to the process that holds it', () => {
        const { a } = createProcesses();
        const socket = new TestWebSocket('ws://unregistered');
        socket.open();
        a.socketServer.registerConnection(new ConnectionContext({ id: SESSION, socket, generationId: 'g1' }), 1);

        expect(a.decideDelivery()).toBe('not-here');
    });

    it('writes to the newest connection while the holder of the older one has not answered', async () => {
        const { cluster, a, b } = createProcesses();
        await a.connect(1);
        await b.connect(2);

        expect(b.route(2)).toBe('awaiting-holders');
        expect(b.decideDelivery()).toBe('write');
        // A process that has not heard of the newer connection still writes to the one it holds: the stated window.
        expect(a.decideDelivery()).toBe('write');

        await cluster.deliverAll();
        expect(a.decideDelivery()).toBe('not-here');
        expect(b.decideDelivery()).toBe('write');
        expect([a.refusedDeliveries, b.refusedDeliveries]).toEqual([0, 0]);
    });

    it('leaves a session it holds no open socket of to another process also when its own lease is not valid, and counts nothing', async () => {
        const { a } = createProcesses();
        const socket = await a.connect(1);
        a.isOwnLeaseValid = false;
        expect(a.handover.decideDelivery(undefined)).toBe('not-here');

        socket!.close();

        expect(a.decideDelivery()).toBe('not-here');
        expect(a.refusedDeliveries).toBe(0);
    });

    it('refuses, and counts each refusal, once its own lease is not valid, whether or not it awaits a holder', async () => {
        const { a, b } = createProcesses();
        await a.connect(1);
        await b.connect(2);
        a.isOwnLeaseValid = false;
        b.isOwnLeaseValid = false;

        expect(a.decideDelivery()).toBe('refuse');
        expect(b.decideDelivery()).toBe('refuse');
        expect(b.decideDelivery()).toBe('refuse');
        expect([a.refusedDeliveries, b.refusedDeliveries]).toEqual([1, 2]);

        b.isOwnLeaseValid = true;
        expect(b.decideDelivery()).toBe('write');
        expect(b.refusedDeliveries).toBe(2);
    });
});
