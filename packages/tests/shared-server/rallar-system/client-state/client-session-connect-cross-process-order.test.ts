import { describe, expect, it } from 'vitest';

import type {
    ClientMutationCommand,
    ClientMutationComputed,
    ClientMutationRead
} from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import { computeClientSessionConnect } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-session-connect.ts';
import { computeClientSessionDisconnect } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-session-disconnect.ts';

import {
    connectCommand,
    disconnectCommand,
    emptyRead,
    readAfterWrite,
    requireWrite,
    sessionFrom,
    withInboxRowNumber
} from './client-mutation-compute-test-fixtures.ts';

// Process A's clock is ahead of process B's. The browser's session connected on A at A's 2 000 and
// reconnects later on B, which mints 1 900. The durable connect must take B's newer generation.
// What orders the two is the inbox row number each connect carries: A's connect is row 11, B's later one row 12.
const OLDER_ROW_NUMBER = 11;
const NEWER_ROW_NUMBER = 12;

type ConnectCommand = Extract<ClientMutationCommand, { operation: 'connectSession' | 'connectAuthorisedWsSession'; }>;
type DisconnectCommand = Extract<ClientMutationCommand, { operation: 'disconnectSession' | 'disconnectAuthorisedWsSession'; }>;

/** An HTTP connect as the mutation dispatcher computes it: ordered by its own inbox row number. */
function computeHttpConnect(command: ConnectCommand, read: ClientMutationRead): ClientMutationComputed {
    return computeClientSessionConnect({ command, read, generationVersion: command.facts.inboxRowNumber });
}

describe.each([
    { case: 'cross-process clock skew (B behind A)', olderId: 'gen-a', newerId: 'gen-b', newerStart: 1_900 },
    { case: 'equal starts, newer id sorts first', olderId: 'gen-z', newerId: 'gen-0', newerStart: 2_000 }
])('durable session connect across processes: $case', ({ olderId, newerId, newerStart }) => {
    function connectOlder() {
        const command = withInboxRowNumber(connectCommand('connect-a', olderId, 2_000) as ConnectCommand, OLDER_ROW_NUMBER);
        return requireWrite(computeHttpConnect(command, emptyRead(command)));
    }

    function connectNewer(): ConnectCommand {
        return withInboxRowNumber(connectCommand('connect-b', newerId, newerStart) as ConnectCommand, NEWER_ROW_NUMBER);
    }

    it('accepts the newer generation over the older one', () => {
        const older = connectOlder();
        const reconnect = connectNewer();

        const computed = computeHttpConnect(reconnect, readAfterWrite(reconnect, older));

        expect(computed.outcome).toBe('write');
    });

    it('leaves the newer generation active after the older generation\'s late close', () => {
        const older = connectOlder();
        const reconnect = connectNewer();
        const afterReconnect = computeHttpConnect(reconnect, readAfterWrite(reconnect, older));
        const current = afterReconnect.outcome === 'write' ? afterReconnect : older;
        const lateClose = disconnectCommand('disconnect-a', olderId) as DisconnectCommand;

        const closed = computeClientSessionDisconnect({ command: lateClose, read: readAfterWrite(lateClose, current) });
        const session = closed.outcome === 'write' ? sessionFrom(closed) : sessionFrom(current);

        expect(session).toMatchObject({ generationId: newerId, status: 'active' });
    });
});
