import type { ClientStateWritten } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import { createTestClientStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { expect, it } from 'vitest';

import { ClientMutationIdempotencyConflictError } from '@shared-server/rallar-system/client-state/mutation/result-validation/assert-client-mutation.ts';
import { ClientStateRepository } from '@shared-server/rallar-system/client-state/persistence/client-state-repository.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import { FakeRuntimeStateRepository } from '../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { CLIENT_MUTATION_SERVICE_SCOPE, toClientPrincipalRef } from './client-state-service-test-fixtures.ts';
import type { ClientStatePhaseTestDriver } from './client-state-test-driver-contracts.ts';
import { createClientStateTestDriver, getClientStateTestOutbox } from './client-state-test-runtime.ts';

it('advances authorised websocket generations with complete receipt delivery and makes an old close stale', async () => {
    const scenario = await runGenerationAdvanceScenario(Date.now() + 60_000);

    expect(scenario.second).toMatchObject({
        status: 'ok',
        result: {
            snapshot: {
                principal: {
                    principalId: 'alice',
                    snapshotVersion: 3
                }
            }
        }
    });
    expect(scenario.first.result?.event?.eventType).toBe('session-connected');
    expect(scenario.second.result?.event?.eventType).toBe('session-connected');
    expect(scenario.third.result?.event?.eventType).toBe('session-connected');
    // Rows in order: ticket 1 and its connect, the close, ticket 2 and its connect, ticket 3. A connect holds its ticket's.
    expect([scenario.first, scenario.second, scenario.third].map((written) => written.result!.snapshot.activeSessions[0]!.generationVersion))
        .toEqual([1, 4, 6]);
    expect(scenario.staleClose.result?.snapshot.activeSessions).toEqual([
        expect.objectContaining({
            sessionId: scenario.authSession.sessionId,
            generationId: 'ws-generation-3',
            generationVersion: 6,
            status: 'active'
        })
    ]);

    const repository = createTestClientStateRepository(scenario.runtimeRepository);
    expect(
        await repository.findSession({
            ...toClientPrincipalRef('alice'),
            clientInstanceId: 'alice',
            sessionId: scenario.authSession.sessionId
        })
    ).toMatchObject({
        generationId: 'ws-generation-3',
        generationVersion: 6,
        status: 'active'
    });
    expect(
        (await repository.listEvents(toClientPrincipalRef('alice'))).map((event) => event.eventType)
    ).toEqual([
        'session-connected',
        'session-disconnected',
        'session-connected',
        'session-connected'
    ]);
    await expectGenerationReceiptOutbox(scenario.runtimeRepository, repository);
});

it('orders websocket generations by their versions, not by start time, and bootstraps the authorised principal', async () => {
    const scenario = await runOrderedGenerationScenario(Date.now() + 60_000);

    expect(scenario.earlierCommit.result?.snapshot).toMatchObject({
        principal: {
            username: 'alice-login',
            displayName: 'Alice Display',
            roles: ['member']
        },
        activeSessions: [
            {
                generationId: 'generation-b',
                generationVersion: 1,
                connectedAtEpochMs: 200
            }
        ]
    });
    expect(scenario.laterCommit.result?.event?.eventType).toBe('session-connected');
    expect(scenario.laterCommit.result?.snapshot.activeSessions).toEqual([
        expect.objectContaining({
            generationId: 'generation-a',
            // Row 1 is generation-b's ticket, row 2 its connect, row 3 this connect's ticket.
            generationVersion: 3,
            connectedAtEpochMs: 100
        })
    ]);
    expect(scenario.superseded.result?.event).toBeNull();
    expect(scenario.superseded.result?.snapshot).toEqual(scenario.laterCommit.result?.snapshot);
    expect(scenario.entriesAfterSuperseded).toBe(scenario.entriesBeforeSuperseded);
    await expect(
        scenario.service.registerAuthorisedWsClientSession(scenario.authSession, 'generation-b', {
            applicationId: CLIENT_MUTATION_SERVICE_SCOPE.applicationId,
            workspaceId: CLIENT_MUTATION_SERVICE_SCOPE.workspaceId,
            displayName: 'Different Canonical Display',
            connectedAtEpochMs: 200,
            expiresAtEpochMs: scenario.expiresAtEpochMs
        })
    ).rejects.toBeInstanceOf(ClientMutationIdempotencyConflictError);
    // The replacing connect: no later row carries its command id, as its own snapshot page carries the replaced one's.
    const authorisedCommandId = 'authorised-ws:connect:ws-session-ordered:generation-a';
    const authorisedOutbox = getClientStateTestOutbox(scenario.runtimeRepository).filter((entry) => entry.resource.includes(authorisedCommandId));
    const authorisedReceipt = await createTestClientStateRepository(
        scenario.runtimeRepository
    ).findIdempotentClientMutationReceipt(toClientPrincipalRef('alice'), authorisedCommandId);
    expect(authorisedReceipt?.receipt.commandHash).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(authorisedOutbox.map((entry) => entry.key.resourceId)).toEqual(
        authorisedReceipt?.receipt.outboxIds
    );

    await expectRestGenerationOrdering(scenario);
});

it('documents today\'s cost: each authorised connect emits at most two rows plus one snapshot page per live session of the shared principal', async () => {
    const runtimeRepository = new FakeRuntimeStateRepository();
    const service = createClientStateTestDriver({ runtimeRepository, now: () => 5_000, serviceId: 'client-service' });
    const outboxRowsPerConnect: number[] = [];
    for (let index = 0; index < 4; index += 1) {
        const outboxBefore = getClientStateTestOutbox(runtimeRepository).length;
        await service.registerAuthorisedWsClientSession(
            { clientId: 'alice', username: 'alice', accessToken: 'token', sessionId: `shared-session-${index}`, expiresAtEpochMs: 60_000 },
            `shared-generation-${index}`,
            { ...CLIENT_MUTATION_SERVICE_SCOPE, connectedAtEpochMs: 100 + index, expiresAtEpochMs: 65_000 }
        );
        outboxRowsPerConnect.push(getClientStateTestOutbox(runtimeRepository).length - outboxBefore);
    }

    const liveSessionsPerConnect = [1, 2, 3, 4];
    expect(outboxRowsPerConnect).toHaveLength(liveSessionsPerConnect.length);
    outboxRowsPerConnect.forEach((outboxRows, index) => {
        expect(outboxRows).toBeLessThanOrEqual(2 + liveSessionsPerConnect[index]!);
    });
});

interface GenerationAdvanceScenario {
    readonly authSession: AuthSession;
    readonly first: ClientStateWritten;
    readonly runtimeRepository: FakeRuntimeStateRepository;
    readonly second: ClientStateWritten;
    readonly staleClose: ClientStateWritten;
    readonly third: ClientStateWritten;
}

async function runGenerationAdvanceScenario(expiresAtEpochMs: number): Promise<GenerationAdvanceScenario> {
    const runtimeRepository = new FakeRuntimeStateRepository();
    const service = createClientStateTestDriver({
        runtimeRepository,
        now: () => 5_000,
        serviceId: 'client-service'
    });
    const authSession: AuthSession = {
        clientId: 'alice',
        username: 'alice',
        accessToken: 'token',
        sessionId: 'ws-session-1',
        expiresAtEpochMs: 60_000
    };
    const first = await service.registerAuthorisedWsClientSession(authSession, 'ws-generation-1', {
        ...CLIENT_MUTATION_SERVICE_SCOPE,
        connectedAtEpochMs: 100,
        expiresAtEpochMs
    });
    await service.disconnectAuthorisedWsClientSession(authSession.sessionId, 'ws-generation-1', 'first-close');
    const second = await service.registerAuthorisedWsClientSession(authSession, 'ws-generation-2', {
        ...CLIENT_MUTATION_SERVICE_SCOPE,
        connectedAtEpochMs: 200,
        expiresAtEpochMs
    });
    const third = await service.registerAuthorisedWsClientSession(authSession, 'ws-generation-3', {
        ...CLIENT_MUTATION_SERVICE_SCOPE,
        connectedAtEpochMs: 300,
        expiresAtEpochMs
    });
    const staleClose = await service.disconnectAuthorisedWsClientSession(
        authSession.sessionId,
        'ws-generation-2',
        'delayed-second-close'
    );
    return { authSession, first, runtimeRepository, second, staleClose, third };
}

async function expectGenerationReceiptOutbox(
    runtimeRepository: FakeRuntimeStateRepository,
    repository: ClientStateRepository
): Promise<void> {
    const commandIds = [
        'authorised-ws:connect:ws-session-1:ws-generation-1',
        'authorised-ws:connect:ws-session-1:ws-generation-2',
        'authorised-ws:connect:ws-session-1:ws-generation-3',
        'authorised-ws:disconnect:ws-session-1:ws-generation-1'
    ];
    const outbox = getClientStateTestOutbox(runtimeRepository);
    // Each connect: its event and its own-session snapshot page; the disconnect: its event alone. No co-member exists.
    expect(outbox).toHaveLength(7);
    for (const commandId of commandIds) {
        const receipt = await repository.findIdempotentClientMutationReceipt(
            toClientPrincipalRef('alice'),
            commandId
        );
        const commandEntries = outbox.filter((entry) => receipt?.receipt.outboxIds.includes(entry.key.resourceId));
        const messages = commandEntries.map((entry) => decodePersistedALMessage(entry.resource));
        expect(messages.filter((message) => message.route.topicId === 'client-state.event')).toHaveLength(1);
        expect(messages.filter((message) => message.route.topicId === 'client-state.snapshot'))
            .toHaveLength(commandId.includes(':connect:') ? 1 : 0);
        expect(messages.filter((message) => message.route.topicId === 'client-state.co-member-view')).toEqual([]);
        expect(messages.filter((message) => message.targets?.mode === 'unicast').map((message) => message.targets))
            .toEqual(commandId.includes(':connect:') ? [{ mode: 'unicast', toPeerId: 'ws-session-1' }] : []);
        expect(receipt?.receipt.outboxIds).toEqual(commandEntries.map((entry) => entry.key.resourceId));
    }
}

interface OrderedGenerationScenario {
    readonly authSession: AuthSession;
    readonly earlierCommit: ClientStateWritten;
    readonly expiresAtEpochMs: number;
    readonly laterCommit: ClientStateWritten;
    readonly superseded: ClientStateWritten;
    readonly entriesBeforeSuperseded: number;
    readonly entriesAfterSuperseded: number;
    readonly runtimeRepository: FakeRuntimeStateRepository;
    readonly service: ClientStatePhaseTestDriver;
}

async function runOrderedGenerationScenario(expiresAtEpochMs: number): Promise<OrderedGenerationScenario> {
    const runtimeRepository = new FakeRuntimeStateRepository();
    const service = createClientStateTestDriver({
        runtimeRepository,
        now: () => 10_000,
        serviceId: 'client-service'
    });
    const authSession: AuthSession = {
        clientId: 'alice',
        username: 'alice-login',
        accessToken: 'token',
        sessionId: 'ws-session-ordered',
        expiresAtEpochMs: 60_000
    };
    const earlierCommit = await service.registerAuthorisedWsClientSession(authSession, 'generation-b', {
        ...CLIENT_MUTATION_SERVICE_SCOPE,
        displayName: 'Alice Display',
        connectedAtEpochMs: 200,
        expiresAtEpochMs
    });
    // Another process's clock gives the later connect the earlier start and the id that sorts first.
    const laterCommit = await service.registerAuthorisedWsClientSession(authSession, 'generation-a', {
        ...CLIENT_MUTATION_SERVICE_SCOPE,
        displayName: 'Alice Display',
        connectedAtEpochMs: 100,
        expiresAtEpochMs
    });
    // A ticket issued before both, whose connect runs last with the latest start.
    const entriesBeforeSuperseded = runtimeRepository.data.size;
    const superseded = await service.registerAuthorisedWsClientSession(authSession, 'generation-superseded', {
        ...CLIENT_MUTATION_SERVICE_SCOPE,
        displayName: 'Ignored Old Display',
        connectedAtEpochMs: 300,
        expiresAtEpochMs,
        ticketGenerationVersion: 1
    });
    return {
        authSession,
        superseded,
        entriesBeforeSuperseded,
        entriesAfterSuperseded: runtimeRepository.data.size,
        earlierCommit,
        expiresAtEpochMs,
        laterCommit,
        runtimeRepository,
        service
    };
}

async function expectRestGenerationOrdering(scenario: OrderedGenerationScenario): Promise<void> {
    await scenario.service.connectSession(CLIENT_MUTATION_SERVICE_SCOPE, 'alice', 'alice-rest', 'rest-session', {
        generationId: 'rest-current',
        connectedAtEpochMs: 300,
        expiresAtEpochMs: scenario.expiresAtEpochMs,
        requestId: 'rest-current-connect'
    });
    // An HTTP connect is ordered by its own inbox row number, so one that names no start still replaces an older one.
    const laterWithoutStart = await scenario.service.connectSession(
        CLIENT_MUTATION_SERVICE_SCOPE,
        'alice',
        'alice-rest',
        'rest-session',
        {
            generationId: 'rest-later-without-start',
            expiresAtEpochMs: scenario.expiresAtEpochMs,
            requestId: 'rest-later-without-start'
        }
    );
    expect(laterWithoutStart.result?.event?.eventType).toBe('session-connected');
    expect(laterWithoutStart.result?.snapshot.activeSessions).toEqual(
        expect.arrayContaining([
            expect.objectContaining({ sessionId: 'rest-session', generationId: 'rest-later-without-start' })
        ])
    );
}
