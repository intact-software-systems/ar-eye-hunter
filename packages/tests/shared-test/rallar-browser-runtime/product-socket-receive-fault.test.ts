import { afterEach, expect, it, vi } from 'vitest';

import {
    createProductSocketReceiveFault,
    installProductSocketReceiveFault
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/product-socket-receive-fault.ts';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';

import { toALSlimWireText } from '../../shared/al-contracts/wire-form/to-al-slim-wire-text.ts';

afterEach(() => {
    vi.unstubAllGlobals();
});

it('keeps every frame with the text from a listener the product socket adds later, until receive-all, and no other socket\'s', () => {
    vi.stubGlobal('WebSocket', class extends EventTarget {});
    const productSockets = new Set<WebSocket>();
    const fault = createProductSocketReceiveFault((socket) => productSockets.has(socket));
    installProductSocketReceiveFault(fault);
    const received: string[] = [];
    const open = (name: string): WebSocket => {
        const socket = new WebSocket('ws://localhost');
        socket.addEventListener('message', (event) => received.push(`${name}:${event.data}`));
        return socket;
    };
    const receive = (socket: WebSocket, data: string) => socket.dispatchEvent(new MessageEvent('message', { data }));
    const productSocket = open('product');
    productSockets.add(productSocket);
    const controlSocket = open('control');

    receive(productSocket, 'lost-1 before');
    fault.withholdReceived('lost-1');
    receive(productSocket, 'lost-1 first copy');
    receive(productSocket, 'lost-1 second copy');
    receive(productSocket, 'lost-2');
    receive(controlSocket, 'lost-1');
    const reopenedSocket = open('reopened');
    productSockets.add(reopenedSocket);
    receive(reopenedSocket, 'lost-1');
    fault.receiveAll();
    receive(reopenedSocket, 'lost-1 resent');

    expect(received).toEqual([
        'product:lost-1 before',
        'product:lost-2',
        'control:lost-1',
        'reopened:lost-1 resent'
    ]);
});

it('knows a frame in the slim form by the text its message has in today\'s form', () => {
    const fault = createProductSocketReceiveFault(() => true);
    const socket = Object.create(null) as WebSocket;
    const frame = toALSlimWireText(newALUntargetedMessage({
        createdAtEpochMs: 1,
        senderId: 'a',
        route: newALRoute('room.notes', 'room-1', 'resource-1'),
        typeId: 'room.notes',
        resource: { text: 'hello' }
    }));

    fault.withholdReceived('"typeId":"room.notes"');
    expect(fault.isWithheld(socket, frame)).toBe(true);
    fault.withholdReceived('"typeId":"room.other"');
    expect(fault.isWithheld(socket, frame)).toBe(false);
});
