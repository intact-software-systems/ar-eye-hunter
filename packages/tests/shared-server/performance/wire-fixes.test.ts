import { describe, expect, it } from 'vitest';

import { WIRE_FIXES, type WireMessage } from '../../../../scripts/platform/perf/wire-capture/wire-fixes.ts';

const COMMAND = 'command-1:principal-state';

describe('wire fixes', () => {
    it('silences a heartbeat and the snapshot of the same command, and nothing else', () => {
        const heartbeat = toMessage(`${COMMAND}:event:revision=2`, { eventType: 'session-heartbeat' });
        const heartbeatSnapshot = toPage(`${COMMAND}:snapshot:revision=2`, 'transfer-2');
        const connect = toMessage('command-2:principal-state:event:revision=3', { eventType: 'session-connected' });
        const connectSnapshot = toPage('command-2:principal-state:snapshot:revision=3', 'transfer-3');

        const left = rewrite('silent liveness', [heartbeatSnapshot, heartbeat, connectSnapshot, connect]);

        expect(left).toEqual([connectSnapshot, connect]);
    });

    it('keeps the first copy of each snapshot page', () => {
        const first = toPage('snapshot-1', 'transfer-1');
        const other = toPage('snapshot-2', 'transfer-2');

        expect(rewrite('one copy of a snapshot page', [first, toPage('snapshot-1', 'transfer-1'), other]))
            .toEqual([first, other]);
    });

    it('keeps the last receipt of each message', () => {
        const admitted = toMessage('r1', { msgId: 'note-1', phase: 'admitted' }, 'al.control.receipt.v1');
        const complete = toMessage('r2', { msgId: 'note-1', phase: 'complete' }, 'al.control.receipt.v1');
        const other = toMessage('r3', { msgId: 'note-2', phase: 'admitted' }, 'al.control.receipt.v1');

        expect(rewrite('one receipt per message', [admitted, other, complete])).toEqual([other, complete]);
    });

    it('carries a snapshot page as nested values without losing its content', () => {
        const [page] = rewrite('platform payload as a value', [toPage('snapshot-1', 'transfer-1')]);

        expect(page.payload).toMatchObject({ resource: { transferId: 'transfer-1', chunk: { stateRevision: 2 } } });
    });

    it('drops only the envelope fields another field repeats', () => {
        const message = {
            ...toMessage('m1', { value: 1 }),
            audit: { createdBy: 'session-1' },
            constraints: { expiresAtMs: 5 },
            qos: { durability: { algo: 'volatile' }, expiry: { algo: 'expires-at' } },
            targets: { mode: 'broadcast', groupRef: { groupId: 'room-1' }, recipientPeerIds: ['session-2'] }
        };

        expect(rewrite('lean envelope', [message])).toEqual([{
            id: { msgId: 'm1' },
            constraints: { expiresAtMs: 5 },
            qos: { durability: { algo: 'volatile' } },
            targets: { mode: 'broadcast', groupRef: { groupId: 'room-1' } },
            payload: { typeId: 'client-state.event', resource: '{"value":1}' }
        }]);
    });
});

function rewrite(name: string, messages: readonly WireMessage[]): readonly WireMessage[] {
    return WIRE_FIXES.find((fix) => fix.name === name)!.rewrite(messages);
}

function toMessage(msgId: string, resource: WireMessage, typeId = 'client-state.event'): WireMessage {
    return { id: { msgId }, payload: { typeId, contentType: 'application/json', resource: JSON.stringify(resource) } };
}

function toPage(originalMessageId: string, transferId: string): WireMessage {
    return toMessage(`page-of-${originalMessageId}`, {
        kind: 'state-snapshot-page',
        originalMessageId,
        transferId,
        index: 0,
        count: 1,
        chunk: JSON.stringify({ stateRevision: 2 })
    }, 'client-state.snapshot');
}
