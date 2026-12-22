import { describe, expect, it } from 'vitest';

import { toClientStateWritten } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import {
    assertAuthorisedWsConnectOperation,
    computeAuthorisedWsConnectOperation,
    type ComputeAuthorisedWsConnectOperationInput
} from '@shared-server/rallar-system/client-state/inbox/client-state-inbox-computation.ts';
import { resolveAuthorisedWsConnectGenerationVersion } from '@shared-server/rallar-system/client-state/inbox/resolve-authorised-ws-connect-generation-version.ts';
import type {
    ClientMutationCommand,
    ClientMutationComputed,
    ClientMutationRead
} from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import { computeClientMutation } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-mutation.ts';
import { computeClientSessionConnect } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-session-connect.ts';
import { computeClientSessionExpiry } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-session-expiry.ts';
import { computeClientSessionHeartbeat } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-session-heartbeat.ts';
import { assertClientMutationInvariants } from '@shared-server/rallar-system/client-state/mutation/result-validation/assert-client-mutation.ts';

import {
    AUTHORISED_CONNECT_TICKET_GENERATION_VERSION,
    authorisedConnectOperationInput,
    connectCommand,
    emptyRead,
    expiryCommand,
    heartbeatCommand,
    readAfterWrite,
    requireWrite,
    sessionFrom,
    withInboxRowNumber
} from './client-mutation-compute-test-fixtures.ts';

type ConnectCommand = Extract<ClientMutationCommand, { operation: 'connectSession' | 'connectAuthorisedWsSession'; }>;

function httpConnect(generationId: string, inboxRowNumber: number, connectedAtEpochMs = 2_000): ConnectCommand {
    return withInboxRowNumber(
        connectCommand(`connect-${generationId}`, generationId, connectedAtEpochMs) as ConnectCommand,
        inboxRowNumber
    );
}

function writeConnect(command: ConnectCommand) {
    return requireWrite(computeHttpConnect(command, emptyRead(command)));
}

/** An HTTP connect as the mutation dispatcher computes it: ordered by its own inbox row number. */
function computeHttpConnect(command: ConnectCommand, read: ClientMutationRead): ClientMutationComputed {
    return computeClientSessionConnect({ command, read, generationVersion: command.facts.inboxRowNumber });
}

describe('an HTTP connect\'s generation version', () => {
    it('creates the session with the connect\'s own inbox row number', () => {
        expect(sessionFrom(writeConnect(httpConnect('generation-a', 41)))).toMatchObject({
            generationId: 'generation-a',
            generationVersion: 41,
            status: 'active'
        });
    });

    it('LATE: leaves B current when A, numbered lower, is computed after B committed', () => {
        const b = writeConnect(httpConnect('generation-b', 12, 1_900));
        const a = httpConnect('generation-a', 11, 2_000);

        const computed = computeHttpConnect(a, readAfterWrite(a, b));

        expect(computed).toMatchObject({ outcome: 'no-op', persistIdempotency: false });
        expect(computed.outcome === 'no-op' && computed.snapshot.activeSessions).toEqual([
            expect.objectContaining({ generationId: 'generation-b', generationVersion: 12, status: 'active' })
        ]);
    });

    it('keeps the stored version through a heartbeat and an expiry of the generation', () => {
        const connect = withInboxRowNumber(connectCommand() as ConnectCommand, 41);
        const connected = writeConnect(connect);
        const heartbeat = withInboxRowNumber(heartbeatCommand(), 42) as Extract<ClientMutationCommand, { operation: 'heartbeatSession'; }>;
        const expiry = expiryCommand('expire-client-session:session-1:generation-1:41:8000') as Extract<ClientMutationCommand, { operation: 'expireSession'; }>;
        const observed = { ...expiry, input: { ...expiry.input, generationVersion: 41 } };

        const heartbeated = requireWrite(computeClientSessionHeartbeat({ command: heartbeat, read: readAfterWrite(heartbeat, connected) }));
        const expired = requireWrite(computeClientSessionExpiry({ command: observed, read: readAfterWrite(observed, connected) }));

        expect(sessionFrom(heartbeated).generationVersion).toBe(41);
        expect(sessionFrom(expired).generationVersion).toBe(41);
    });

    it('rejects a computed session whose version is not the connect\'s number', () => {
        const a = writeConnect(httpConnect('generation-a', 11));
        const b = httpConnect('generation-b', 12);
        const read = readAfterWrite(b, a);
        const computed = requireWrite(computeHttpConnect(b, read));
        const forged = {
            ...computed,
            session: { ...computed.session, value: { ...sessionFrom(computed), generationVersion: 13 } }
        } as typeof computed;

        expect(() => assertClientMutationInvariants({ command: b, read, computed })).not.toThrow();
        expect(() => assertClientMutationInvariants({ command: b, read, computed: forged })).toThrow();
    });
});

describe('an authorised WebSocket connect\'s generation version', () => {
    /** The fixture's connect of generation-1, reading the session as a connect numbered `storedVersion` left it. */
    function connectOver(storedVersion: number): ComputeAuthorisedWsConnectOperationInput {
        const input = authorisedConnectOperationInput();
        const stored = writeConnect(httpConnect('generation-stored', storedVersion));
        return { ...input, read: readAfterWrite(input.command, stored) };
    }

    it('takes the version of the ticket it consumes, not its own inbox row number', () => {
        const input = authorisedConnectOperationInput();

        const computed = computeAuthorisedWsConnectOperation(input);

        expect(input.command.facts.inboxRowNumber).not.toBe(AUTHORISED_CONNECT_TICKET_GENERATION_VERSION);
        expect(computed.outcome === 'completed' && computed.durableResult.result.snapshot.activeSessions).toEqual([
            expect.objectContaining({
                generationId: 'generation-1',
                generationVersion: AUTHORISED_CONNECT_TICKET_GENERATION_VERSION
            })
        ]);
    });

    it('replaces a generation numbered lower than its ticket', () => {
        const input = connectOver(AUTHORISED_CONNECT_TICKET_GENERATION_VERSION - 1);

        const computed = computeAuthorisedWsConnectOperation(input);

        expect(computed.outcome).toBe('completed');
        expect(() => assertAuthorisedWsConnectOperation({ ...input, computed })).not.toThrow();
    });

    it('FROZEN: is inactive, consuming its ticket, when a later-ticketed generation is already stored', () => {
        const input = connectOver(AUTHORISED_CONNECT_TICKET_GENERATION_VERSION + 1);

        const computed = computeAuthorisedWsConnectOperation(input);

        expect(computed).toMatchObject({
            outcome: 'inactive',
            reason: 'generation-superseded',
            durableResult: { status: 'inactive', sessionId: 'session-1', generationId: 'generation-1' }
        });
        expect(computed.outcome === 'inactive' && computed.ticketConsumption).toBeDefined();
        expect(() => assertAuthorisedWsConnectOperation({ ...input, computed })).not.toThrow();
    });

    it('reads its version from the ticket the operation read, the one place a ticket\'s version is held', () => {
        const input = authorisedConnectOperationInput();
        const ticket = input.ticketRead.ticket!;
        const renumbered = { ...input, ticketRead: { ...input.ticketRead, ticket: { ...ticket, value: { ...ticket.value, generationVersion: 77 } } } };

        const computed = computeAuthorisedWsConnectOperation(renumbered);

        expect(computed.outcome === 'completed' && computed.durableResult.result.snapshot.activeSessions).toEqual([
            expect.objectContaining({ generationId: 'generation-1', generationVersion: 77 })
        ]);
        expect(() => assertAuthorisedWsConnectOperation({ ...renumbered, computed })).not.toThrow();
    });

    it('is a client mutation read without any ticket version of its own', () => {
        const input = authorisedConnectOperationInput();
        const read = { ...input.read, ticketGenerationVersion: 41 };

        expect(() => computeAuthorisedWsConnectOperation({ ...input, read })).toThrow(/Client mutation read/u);
    });

    it('is not computed as a mutation without the ticket it consumes', () => {
        const input = authorisedConnectOperationInput();

        expect(() => computeClientMutation({ command: input.command, read: input.read })).toThrow(TypeError);
    });
});

describe('resolveAuthorisedWsConnectGenerationVersion', () => {
    it('selects the version of the active session row that names the connection\'s generation', () => {
        const written = toClientStateWritten(writeConnect(httpConnect('generation-a', 41)));

        expect(resolveAuthorisedWsConnectGenerationVersion(written, { sessionId: 'session-1', generationId: 'generation-a' })).toBe(41);
    });

    it('is undefined for another generation or another session', () => {
        const written = toClientStateWritten(writeConnect(httpConnect('generation-a', 41)));

        expect(resolveAuthorisedWsConnectGenerationVersion(written, { sessionId: 'session-1', generationId: 'generation-b' })).toBeUndefined();
        expect(resolveAuthorisedWsConnectGenerationVersion(written, { sessionId: 'session-2', generationId: 'generation-a' })).toBeUndefined();
    });
});
