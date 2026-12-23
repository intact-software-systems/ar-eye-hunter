import {
    expect,
    it,
    vi
} from 'vitest';

import { createAuthMutationService } from '@shared-server/rallar-system/auth/auth-mutation-service.ts';
import { createHmacAuthCredentialIssuer } from '@shared-server/rallar-system/auth/credentials/auth-credential-issuer.ts';
import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { IssueAuthWsTicketCommand } from '@shared-server/rallar-system/auth/mutation/auth-mutation-contracts.ts';
import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { TestResourceInbox, TestResourceInboxResults } from '../app-inbox/test-support/app-inbox-resource-fixtures.ts';
import { createAppInboxTestDatabase } from '../app-inbox/test-support/app-inbox-test-database.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    createAuthInboxTestRuntime,
    runAuthInboxCommand,
    type AuthInboxTestRuntime
} from './auth-app-inbox-test-runtime.ts';

interface ConsumeExpiredTicketsInput {
    readonly auth: AuthInboxTestRuntime;
    readonly agentTickets: readonly string[];
}

interface LogoutRoutedSessionInput {
    readonly auth: AuthInboxTestRuntime;
    readonly runtimeRepository: FakeRuntimeStateRepository;
    readonly session: IssuedAuthSession;
}

const MATERIALIZATION_PENDING_OBSERVATION_MS = 50;

it(
    'routes registration, ticket issuance, agent batches, and logout through durable commands',
    routesEveryPublicMutationThroughDurableCommands
);

it('waits for delayed auth intent materialization before dequeuing', async () => {
    const auth = createAuthInboxTestRuntime({
        runtimeRepository: new FakeRuntimeStateRepository(),
        serviceId: 'delayed-auth-test-service',
        credentialSecret: 'delayed-auth-secret-0123456789abcdef'
    });
    const materialization = Promise.withResolvers<void>();
    auth.queue.delayNextMaterializationUntil(materialization.promise);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
        let settled = false;
        const registration = registerRoutedUser(auth);
        void registration.then(
            () => {
                settled = true;
            },
            () => {
                settled = true;
            }
        );

        await vi.advanceTimersByTimeAsync(MATERIALIZATION_PENDING_OBSERVATION_MS);
        expect(settled).toBe(false);

        materialization.resolve();
        vi.useRealTimers();
        expect(await registration).toBeDefined();
    }
    finally {
        materialization.resolve();
        vi.useRealTimers();
    }
});

it('cleans up a timed-out queue wait before later command processing', async () => {
    const auth = createAuthInboxTestRuntime({
        runtimeRepository: new FakeRuntimeStateRepository(),
        serviceId: 'timed-out-wait-auth-test-service',
        credentialSecret: 'timed-out-wait-auth-secret-0123456789abcdef'
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
        const timedOut = auth.queue.waitForEntryCount(1, 10);
        const timeoutExpectation = expect(timedOut).rejects.toThrow(
            'ResourceInbox test queue did not reach 1 entries'
        );
        await vi.advanceTimersByTimeAsync(10);

        await timeoutExpectation;
    }
    finally {
        vi.useRealTimers();
    }

    expect(await registerRoutedUser(auth)).toBeDefined();
});

async function routesEveryPublicMutationThroughDurableCommands(): Promise<void> {
    const runtimeRepository = new FakeRuntimeStateRepository();
    const secret = 'all-auth-verbs-secret-0123456789abcdef';
    const clock = { now: Date.now() };
    const auth = createAuthInboxTestRuntime({
        runtimeRepository,
        serviceId: 'auth-test-service',
        credentialSecret: secret,
        nowEpochMs: () => clock.now
    });
    const now = clock.now;
    const clientId = await registerRoutedUser(auth);
    const session = await issueRoutedSession(auth, now, clientId);
    const wsTicket = await issueRoutedWebSocketTicket(auth, session);
    const agentTickets = await issueRoutedAgentTickets(auth, session);
    clock.now = now + 30_001;
    await consumeExpiredRoutedTickets({ auth, agentTickets });
    await logoutRoutedSession({ auth, runtimeRepository, session });
    await expectNoPlaintextCredentials(auth, [
        session.accessToken,
        wsTicket,
        ...agentTickets,
        secret
    ]);
}

async function registerRoutedUser(auth: AuthInboxTestRuntime): Promise<string> {
    const registered = await runAuthInboxCommand({
        pending: auth.service.registerUser({
            requestId: 'register-request',
            traceId: 'trace-auth-test',
            request: {
                username: 'registered-user',
                password: 'password-1'
            }
        }),
        queue: auth.queue,
        reader: auth.reader,
        minimumEntries: 1
    });
    expect(registered.right).toMatchObject({ username: 'registered-user' });
    return registered.right!.clientId;
}

async function issueRoutedSession(
    auth: AuthInboxTestRuntime,
    now: number,
    clientId: string
): Promise<IssuedAuthSession> {
    const login = await runAuthInboxCommand({
        pending: auth.service.issueSession({
            requestId: 'session-request',
            traceId: 'trace-auth-test',
            clientId,
            username: 'registered-user',
            authority: {
                kind: 'registered-user',
                clientId,
                normalizedUsername: 'registered-user',
                userRevision: 0
            },
            ttlMs: 60_000
        }),
        queue: auth.queue,
        reader: auth.reader,
        minimumEntries: 2
    });
    expect(login.right).toBeDefined();
    return {
        ...login.right!,
        issuedAtEpochMs: now
    };
}

async function issueRoutedWebSocketTicket(
    auth: AuthInboxTestRuntime,
    session: IssuedAuthSession
): Promise<string> {
    const wsTicket = await runAuthInboxCommand({
        pending: auth.service.issueWebSocketTicket({
            requestId: 'ws-issue-request',
            traceId: 'trace-auth-test',
            session,
            ttlMs: 30_000
        }),
        queue: auth.queue,
        reader: auth.reader,
        minimumEntries: 3
    });
    expect(wsTicket.right?.ticket).toBeDefined();
    expect(
        (
            await auth.service.issueWebSocketTicket({
                requestId: 'ws-issue-request',
                traceId: 'trace-auth-test',
                session,
                ttlMs: 30_000
            })
        ).right
    ).toEqual(wsTicket.right);
    expect(
        (
            await auth.service.issueWebSocketTicket({
                requestId: 'ws-issue-request',
                traceId: 'trace-auth-test',
                session,
                ttlMs: 30_001
            })
        ).left?.status
    ).toBe(409);
    return wsTicket.right!.ticket;
}

async function issueRoutedAgentTickets(
    auth: AuthInboxTestRuntime,
    session: IssuedAuthSession
): Promise<readonly string[]> {
    const agentTickets = await runAuthInboxCommand({
        pending: auth.service.issueAgentSessionTickets({
            requestId: 'agent-issue-request',
            traceId: 'trace-auth-test',
            session,
            ticketTtlMs: 30_000,
            agents: [
                { agentId: 'agent-a' },
                { agentId: 'agent-b' }
            ]
        }),
        queue: auth.queue,
        reader: auth.reader,
        minimumEntries: 4
    });
    expect(agentTickets.right?.tickets).toHaveLength(2);
    const agentIssueInput = {
        requestId: 'agent-issue-request',
        traceId: 'trace-auth-test',
        session,
        ticketTtlMs: 30_000,
        agents: [
            { agentId: 'agent-a' },
            { agentId: 'agent-b' }
        ]
    } as const;
    expect((await auth.service.issueAgentSessionTickets(agentIssueInput)).right).toEqual(
        agentTickets.right
    );
    expect(
        (
            await auth.service.issueAgentSessionTickets({
                ...agentIssueInput,
                ticketTtlMs: 30_001
            })
        ).left?.status
    ).toBe(409);
    return agentTickets.right!.tickets.map((ticket) => ticket.ticket);
}

async function consumeExpiredRoutedTickets({
    auth,
    agentTickets
}: ConsumeExpiredTicketsInput): Promise<void> {
    const expiredAgent = await runAuthInboxCommand({
        pending: auth.service.consumeAgentSessionTicket({
            requestId: 'agent-expired-consume',
            traceId: 'trace-auth-test',
            ticket: agentTickets[0]
        }),
        queue: auth.queue,
        reader: auth.reader,
        minimumEntries: 5
    });
    expect(expiredAgent.left?.status).toBe(410);
}

async function logoutRoutedSession({
    auth,
    runtimeRepository,
    session
}: LogoutRoutedSessionInput): Promise<void> {
    const logout = await runAuthInboxCommand({
        pending: auth.service.logoutSession({
            requestId: 'logout-request',
            traceId: 'trace-auth-test',
            session
        }),
        queue: auth.queue,
        reader: auth.reader,
        minimumEntries: 6
    });
    expect(logout.right).toEqual({ loggedOut: true });
    expect(
        await new AuthSessionRepository(runtimeRepository).findBySessionId(session.sessionId)
    ).toBeUndefined();
    expect([...auth.database.outboxEntries.values()].map((entry) => entry.typeId)).toContain(
        'WS_OUTBOX'
    );
}

async function expectNoPlaintextCredentials(
    auth: AuthInboxTestRuntime,
    plaintext: readonly string[]
): Promise<void> {
    const durableResources = [
        ...(await auth.queue.readEntries()).map((entry) => entry.resource),
        ...auth.results.allEntries().map((entry) => entry.resource)
    ].join('\n');
    for (const credential of plaintext) {
        expect(durableResources).not.toContain(credential);
    }
}

it('rechecks the parent session before issuing agent credentials', async () => {
    const queue = new TestResourceInbox();
    const results = new TestResourceInboxResults();
    const reader = new InboxQueueReader(queue, { newLaneConcurrency: 1 });
    const runtime = new FakeRuntimeStateRepository();
    const credentialIssuer = createHmacAuthCredentialIssuer(
        'agent-authority-secret-0123456789abcdef'
    );
    const service = new AppAuthInboxService(
        {
            inboxQueueReader: reader,
            resourceInboxRepository: queue,
            resourceInboxResultsRepository: results,
            database: createAppInboxTestDatabase(queue, results, {
                runtimeRepository: runtime
            }),
            authMutationService: createAuthMutationService({
                runtimeRepository: runtime,
                serviceId: 'auth-test-service'
            }),
            credentialIssuer: credentialIssuer,
            passwordDerivationAdmission: new AuthPasswordDerivationAdmission({ maxConcurrentDerivations: 2 })
        },
        {
            finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
            serviceId: 'auth-test-service'
        }
    );
    const now = Date.now();

    const issued = await runAuthInboxCommand({
        pending: service.issueAgentSessionTickets({
            requestId: 'agent-without-authority',
            traceId: 'trace-auth-test',
            session: {
                clientId: 'absent-client',
                username: 'absent-user',
                sessionId: 'absent-session',
                accessToken: 'absent-access-token',
                issuedAtEpochMs: now - 1,
                expiresAtEpochMs: now + 60_000
            },
            ticketTtlMs: 30_000,
            agents: [{ agentId: 'agent-a' }]
        }),
        queue,
        reader,
        minimumEntries: 1
    });

    expect(issued.left).toMatchObject({ status: 401 });
    expect(
        await new AuthSessionRepository(runtime).findBySessionId('agent-session-a')
    ).toBeUndefined();
});

it('rejects websocket ticket issuance when the presented session token differs', async () => {
    const runtime = new FakeRuntimeStateRepository();
    const sessions = new AuthSessionRepository(runtime);
    const credentialIssuer = createHmacAuthCredentialIssuer(
        'ws-authority-secret-0123456789abcdef-extra'
    );
    const now = Date.now();
    const session = {
        clientId: 'client-1',
        username: 'alice',
        sessionId: 'session-1',
        accessToken: await credentialIssuer.issueAccessToken('session-1'),
        issuedAtEpochMs: now - 1,
        expiresAtEpochMs: now + 60_000
    };
    await sessions.putSession(session);
    const ticket = await credentialIssuer.issueWebSocketTicket('ws-wrong-token', session.sessionId);
    const command: IssueAuthWsTicketCommand = {
        version: 1,
        kind: 'issue-ws-ticket',
        requestId: 'ws-wrong-token',
        capturedAtEpochMs: now,
        ticketRecord: {
            ticketDigest: await hashAuthSecret(ticket),
            accessTokenDigest: await hashAuthSecret('wrong-access-token'),
            sessionId: session.sessionId,
            clientId: session.clientId,
            issuedAtEpochMs: now,
            expiresAtEpochMs: now + 30_000,
            generationVersion: 1
        }
    };
    const service = createAuthMutationService({
        runtimeRepository: runtime,
        serviceId: 'auth-test-service'
    });
    const read = await service.read(command);
    const facts = { kind: command.kind, serviceId: service.serviceId, traceId: 'trace-auth-public-command-routing' } as const;
    const computed = service.compute(command, read, facts);

    const issues = service.validate({ command, read, facts, computed });

    expect(issues[0]?.cause.message).toMatch(/authority|token/u);
});
