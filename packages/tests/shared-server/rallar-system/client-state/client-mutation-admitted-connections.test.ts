import { describe, expect, it } from 'vitest';

import type {
    ClientMutationCommand,
    ClientMutationComputedAppliedWrite
} from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import { computeClientSessionConnect } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-session-connect.ts';
import { decodeWsOutboxProvenance, type WsOutboxProvenance } from '@shared-server/rallar-system/websocket/outbox/ws-outbox-provenance.ts';
import type { ClientTransport } from '@shared/api/client-types.ts';

import { connectCommand, emptyRead, requireWrite, withInboxRowNumber } from './client-mutation-compute-test-fixtures.ts';

type ConnectCommand = Extract<ClientMutationCommand, { operation: 'connectSession' | 'connectAuthorisedWsSession'; }>;

function writeConnect(transport: ClientTransport, connectionId: string | null): ClientMutationComputedAppliedWrite {
    const connect = withInboxRowNumber(connectCommand('connect-a', 'generation-a') as ConnectCommand, 41);
    const command = { ...connect, input: { ...connect.input, transport, connectionId } } as ConnectCommand;
    return requireWrite(computeClientSessionConnect({ command, read: emptyRead(command), generationVersion: 41 }));
}

function readProofs(computed: ClientMutationComputedAppliedWrite): readonly WsOutboxProvenance[] {
    return computed.outbox.flatMap(({ write }) => write.provenance === null ? [] : [decodeWsOutboxProvenance(JSON.parse(write.provenance.value))]);
}

describe('the connection a client mutation\'s rows name (D1154)', () => {
    it('names each WebSocket session\'s connection and number in every proof', () => {
        const proofs = readProofs(writeConnect('ws', 'generation-a'));

        expect(proofs.length).toBeGreaterThan(0);
        for (const proof of proofs) {
            expect(proof.admittedConnections).toEqual({ 'session-1': { generationId: 'generation-a', generationVersion: 41 } });
        }
    });

    it.each(
        [
            ['no WebSocket connected', 'http', 'generation-a'],
            ['an HTTP caller calls ws without naming its socket', 'ws', null],
            ['names another socket than its generation', 'ws', 'generation-other']
        ] as const
    )('names no connection for a session %s', (_case, transport, connectionId) => {
        const proofs = readProofs(writeConnect(transport, connectionId));

        expect(proofs.length).toBeGreaterThan(0);
        expect(proofs.filter((proof) => 'admittedConnections' in proof)).toEqual([]);
    });
});
