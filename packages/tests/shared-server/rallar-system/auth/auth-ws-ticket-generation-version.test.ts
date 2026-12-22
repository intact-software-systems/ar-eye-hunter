import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { WS_AUTH_TICKETS_NAMESPACE } from '@shared-server/rallar-system/auth/persistence/auth-storage-keys.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import {
    createAuthInboxTestRuntime,
    runAuthInboxCommand,
    type AuthInboxTestRuntime
} from './auth-app-inbox-test-runtime.ts';

interface IssuedTestTicket {
    readonly ticket: string;
    readonly generationVersion: number | undefined;
}

describe('WebSocket ticket generation version', () => {
    it('stores the issue request\'s own inbox row number in the ticket row', async () => {
        const { auth, sessions, session } = await createTicketIssueRuntime();

        const issued = await issueTicket({ auth, sessions, session, requestId: 'ws-issue-a' });

        expect(issued.generationVersion).toBe(readIssueRowNumber(auth, 'ws-issue-a'));
        expect(Number.isSafeInteger(issued.generationVersion)).toBe(true);
    });

    it('gives a later issue a greater number', async () => {
        const { auth, sessions, session } = await createTicketIssueRuntime();

        const first = await issueTicket({ auth, sessions, session, requestId: 'ws-issue-a' });
        const second = await issueTicket({ auth, sessions, session, requestId: 'ws-issue-b' });

        expect(second.generationVersion).toBeGreaterThan(first.generationVersion!);
    });

    it('answers a replayed issue with the stored ticket and leaves its number unchanged', async () => {
        const { auth, sessions, session } = await createTicketIssueRuntime();
        const first = await issueTicket({ auth, sessions, session, requestId: 'ws-issue-a' });
        await issueTicket({ auth, sessions, session, requestId: 'ws-issue-b' });

        const replay = await auth.service.issueWebSocketTicket({
            requestId: 'ws-issue-a',
            traceId: 'trace-ws-ticket',
            session,
            ttlMs: 30_000
        });

        expect(replay.right?.ticket).toBe(first.ticket);
        expect(await readTicketGenerationVersion(sessions, first.ticket)).toBe(first.generationVersion);
    });

    it('reads a ticket row issued before tickets carried a generation version as no ticket', async () => {
        const { auth, sessions, session, runtime } = await createTicketIssueRuntime();
        const issued = await issueTicket({ auth, sessions, session, requestId: 'ws-issue-a' });
        const [storageKey, stored] = [...runtime.data].find(([key]) => key.includes(WS_AUTH_TICKETS_NAMESPACE))!;
        const { generationVersion: _generationVersion, ...unnumbered } = JSON.parse(stored.value);
        runtime.data.set(storageKey, { ...stored, value: JSON.stringify(unnumbered) });

        const read = await sessions.readWebSocketTicketByDigestEntry(await hashAuthSecret(issued.ticket));

        expect(read).toEqual({ value: undefined, expiredEntry: undefined });
    });
});

async function createTicketIssueRuntime() {
    const runtime = new FakeRuntimeStateRepository();
    const sessions = new AuthSessionRepository(runtime);
    const auth = createAuthInboxTestRuntime({
        runtimeRepository: runtime,
        serviceId: 'auth-ticket-test',
        credentialSecret: 'ws-ticket-secret-0123456789abcdef-extra'
    });
    const now = Date.now();
    const session: IssuedAuthSession = {
        clientId: 'client-1',
        username: 'alice',
        sessionId: 'session-1',
        accessToken: await auth.credentialIssuer.issueAccessToken('session-1'),
        issuedAtEpochMs: now - 1,
        expiresAtEpochMs: now + 60_000
    };
    await sessions.putSession(session);
    return { runtime, sessions, auth, session };
}

async function issueTicket(
    input: Readonly<{
        auth: AuthInboxTestRuntime;
        sessions: AuthSessionRepository;
        session: IssuedAuthSession;
        requestId: string;
    }>
): Promise<IssuedTestTicket> {
    const { auth, sessions, session, requestId } = input;
    const issued = await runAuthInboxCommand({
        pending: auth.service.issueWebSocketTicket({ requestId, traceId: 'trace-ws-ticket', session, ttlMs: 30_000 }),
        queue: auth.queue,
        reader: auth.reader,
        minimumEntries: auth.queue.peekKeys().length + 1
    });
    const ticket = issued.right!.ticket;
    return { ticket, generationVersion: await readTicketGenerationVersion(sessions, ticket) };
}

async function readTicketGenerationVersion(
    sessions: AuthSessionRepository,
    ticket: string
): Promise<number | undefined> {
    const stored = await sessions.findWebSocketTicketByDigestEntry(await hashAuthSecret(ticket));
    return (stored?.value as { generationVersion?: number; } | undefined)?.generationVersion;
}

function readIssueRowNumber(auth: AuthInboxTestRuntime, requestId: string): number {
    const row = auth.queue.peekKeys()
        .map((key) => auth.queue.peek(key)!)
        .find((entry) => entry.key.topicId === AppInboxType.AUTH_WS_TICKET_ISSUE && entry.key.resourceId.includes(requestId));
    return Number(row?.db?.id);
}
