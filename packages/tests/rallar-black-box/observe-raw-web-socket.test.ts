import { expect, it, vi } from 'vitest';

import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';

import { observeRawWebSocket } from '../../../apps/rallar-black-box/src/legacy/diagnostics/websocket/observe-raw-web-socket.ts';
import { toALSlimWireText } from '../shared/al-contracts/wire-form/to-al-slim-wire-text.ts';

const MESSAGE = newALUntargetedMessage({
    createdAtEpochMs: 1,
    senderId: 'a',
    route: newALRoute('room.notes', 'room-1', 'resource-1'),
    typeId: 'room.notes',
    resource: { text: 'hello' }
});
const MESSAGE_VALUE = JSON.parse(JSON.stringify(MESSAGE));

it.each([
    { name: 'a message in today\'s form', frame: JSON.stringify(MESSAGE), data: MESSAGE_VALUE },
    { name: 'a message in the slim form', frame: toALSlimWireText(MESSAGE), data: MESSAGE_VALUE },
    { name: 'a text that is no message', frame: 'clock 1', data: 'clock 1' }
])('records $name as what it says', ({ frame, data }) => {
    const socket = new EventTarget() as WebSocket;
    const recordEvent = vi.fn();
    observeRawWebSocket({
        socket,
        connection: 'raw',
        url: 'ws://localhost',
        label: 'Open',
        startedAtEpochMs: 1,
        recordEvent,
        setWaitStatus: vi.fn(),
        setActionFeedback: vi.fn()
    });

    socket.dispatchEvent(new MessageEvent('message', { data: frame }));

    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ payload: { connection: 'raw', data } }));
});
