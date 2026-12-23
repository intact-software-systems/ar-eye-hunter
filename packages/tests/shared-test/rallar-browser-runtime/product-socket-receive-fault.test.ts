import { afterEach, expect, it, vi } from 'vitest';

import {
    createProductSocketReceiveFault,
    installProductSocketReceiveFault
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/connection/product-socket-receive-fault.ts';

afterEach(() => {
    vi.unstubAllGlobals();
});

it('keeps every frame with the text from a listener the product socket adds later, until receive-all, and no other socket\'s', () => {
    vi.stubGlobal('WebSocket', class extends EventTarget {});
    let productSocket: WebSocket | undefined;
    const fault = createProductSocketReceiveFault((socket) => socket === productSocket);
    installProductSocketReceiveFault(fault);
    const received: string[] = [];
    const open = (name: string): WebSocket => {
        const socket = new WebSocket('ws://localhost');
        socket.addEventListener('message', (event) => received.push(`${name}:${event.data}`));
        return socket;
    };
    const receive = (socket: WebSocket, data: string) => socket.dispatchEvent(new MessageEvent('message', { data }));
    productSocket = open('product');
    const controlSocket = open('control');

    receive(productSocket, 'lost-1 before');
    fault.withholdReceived('lost-1');
    receive(productSocket, 'lost-1 first copy');
    receive(productSocket, 'lost-1 second copy');
    receive(productSocket, 'lost-2');
    receive(controlSocket, 'lost-1');
    productSocket = open('reopened');
    receive(productSocket, 'lost-1');
    fault.receiveAll();
    receive(productSocket, 'lost-1 resent');

    expect(received).toEqual([
        'product:lost-1 before',
        'product:lost-2',
        'control:lost-1',
        'reopened:lost-1 resent'
    ]);
});
