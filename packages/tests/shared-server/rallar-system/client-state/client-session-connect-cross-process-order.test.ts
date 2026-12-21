import { describe, expect, it } from 'vitest';

import type { ClientMutationCommand } from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import { computeClientSessionConnect } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-session-connect.ts';
import { computeClientSessionDisconnect } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-session-disconnect.ts';

import {
    connectCommand,
    disconnectCommand,
    emptyRead,
    readAfterWrite,
    requireWrite,
    sessionFrom
} from './client-mutation-compute-test-fixtures.ts';

// Scratch evidence: process A's clock is ahead of process B's. The browser's session connected on A at A's 2 000 and
// reconnects later on B, which mints 1 900. The durable connect must take B's newer generation.

type ConnectCommand = Extract<ClientMutationCommand, { operation: 'connectSession' | 'connectAuthorisedWsSession'; }>;
type DisconnectCommand = Extract<ClientMutationCommand, { operation: 'disconnectSession' | 'disconnectAuthorisedWsSession'; }>;

describe.each([
    { case: 'cross-process clock skew (B behind A)', olderId: 'gen-a', newerId: 'gen-b', newerStart: 1_900 },
    { case: 'equal starts, newer id sorts first', olderId: 'gen-z', newerId: 'gen-0', newerStart: 2_000 }
])('SCRATCH durable session connect across processes: $case', ({ olderId, newerId, newerStart }) => {
    function connectOlder() {
        const command = connectCommand('connect-a', olderId, 2_000) as ConnectCommand;
        return requireWrite(computeClientSessionConnect({ command, read: emptyRead(command) }));
    }

    it('SCRATCH accepts the newer generation over the older one', () => {
        const older = connectOlder();
        const reconnect = connectCommand('connect-b', newerId, newerStart) as ConnectCommand;

        const computed = computeClientSessionConnect({ command: reconnect, read: readAfterWrite(reconnect, older) });

        expect(computed.outcome).toBe('write');
    });

    it('SCRATCH leaves the newer generation active after the older generation\'s late close', () => {
        const older = connectOlder();
        const reconnect = connectCommand('connect-b', newerId, newerStart) as ConnectCommand;
        const afterReconnect = computeClientSessionConnect({ command: reconnect, read: readAfterWrite(reconnect, older) });
        const current = afterReconnect.outcome === 'write' ? afterReconnect : older;
        const lateClose = disconnectCommand('disconnect-a', olderId) as DisconnectCommand;

        const closed = computeClientSessionDisconnect({ command: lateClose, read: readAfterWrite(lateClose, current) });
        const session = closed.outcome === 'write' ? sessionFrom(closed) : sessionFrom(current);

        expect(session).toMatchObject({ generationId: newerId, status: 'active' });
    });
});
