import {
    describe,
    expect,
    it
} from 'vitest';

import type {
    ClientMutationCommand,
    ClientMutationFacts,
    ClientMutationRead
} from '@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts';
import { assertClientMutationCommand } from '@shared-server/rallar-system/client-state/mutation/command-validation/assert-client-mutation-command.ts';
import { validateClientMutationRequest } from '@shared-server/rallar-system/client-state/mutation/command-validation/validate-client-mutation-request.ts';
import { computeClientMutation } from '@shared-server/rallar-system/client-state/mutation/compute/compute-client-mutation.ts';
import { validateClientMutationAuthorityPolicy } from '@shared-server/rallar-system/client-state/mutation/result-validation/validate-client-mutation-authority-policy.ts';
import { ClientMutationRejectedError } from '@shared-server/rallar-system/client-state/validation/client-mutation-rejection.ts';
import { assertClientMutationMatchesRecompute } from '@shared-test/shared-server/assert-client-mutation-matches-recompute.ts';

import {
    authorisedConnectOperationInput,
    connectCommand,
    disconnectCommand,
    emptyRead,
    heartbeatCommand,
    instanceCommand,
    principalCommand
} from './client-mutation-compute-test-fixtures.ts';
import { deepFreeze } from './client-mutation-concurrency-test-runtime.ts';
import {
    clientMutationPrincipalRef,
    emptyClientMutationRead,
    validAuthority,
    validAuthoritySession,
    validPrincipalCommand
} from './client-mutation-validation-test-fixtures.ts';
import { TEST_WS_OUTBOUND_ADMISSION_NAMESPACE } from './client-state-test-runtime.ts';
import { TEST_DISCONNECTED_SESSION_RETENTION_MS } from './test-disconnected-session-retention.ts';

describe('client mutation validation', () => {
    it('preserves request validation order and exact rejection details', () => {
        expectRejected(
            () =>
                validateClientMutationRequest('connectSession', {
                    generationId: '',
                    unexpected: true
                }),
            'Client connectSession request.unexpected is not allowed'
        );
        expectRejected(
            () =>
                validateClientMutationRequest('connectSession', {
                    generationId: 'generation-1',
                    connectedAtEpochMs: 2_000,
                    lastHeartbeatAtEpochMs: 1_000
                }),
            'Client connect lastHeartbeatAtEpochMs must not predate connectedAtEpochMs'
        );
    });

    it('preserves command root-before-input validation order', () => {
        expectRejected(
            () =>
                assertClientMutationCommand({
                    operation: 'heartbeatSession',
                    commandId: '',
                    requestId: null,
                    aggregateRef: {},
                    facts: {},
                    authority: {},
                    input: {}
                }),
            'Client mutation commandId must be a non-empty string'
        );
    });

    it('preserves issued-session authority expiry validation', () => {
        expectRejected(
            () =>
                assertClientMutationCommand({
                    operation: 'upsertPrincipal',
                    commandId: 'command-1',
                    requestId: null,
                    aggregateRef: {
                        applicationId: 'app-1',
                        workspaceId: 'workspace-1',
                        principalId: 'alice'
                    },
                    facts: validFacts(),
                    authority: {
                        kind: 'issued-session',
                        version: 1,
                        principalId: 'alice',
                        sessionId: 'auth-session',
                        sessionIssuedAtEpochMs: 2_000,
                        sessionExpiresAtEpochMs: 2_000,
                        applicationId: 'app-1',
                        workspaceId: 'workspace-1',
                        operation: 'upsertPrincipal'
                    },
                    input: {}
                }),
            'Client mutation authority expiry must follow issuance'
        );
    });

    it('refuses facts that name no WS outbound admission namespace', () => {
        const command = validPrincipalCommand();
        const facts = Object.fromEntries(
            Object.entries(command.facts).filter(([key]) => key !== 'wsOutboundAdmissionNamespace')
        );

        expectRejected(
            () => assertClientMutationCommand({ ...command, facts }),
            'Client mutation facts.wsOutboundAdmissionNamespace is required'
        );
        expectRejected(
            () => assertClientMutationCommand({ ...command, facts: { ...command.facts, wsOutboundAdmissionNamespace: '' } }),
            'Client mutation facts.wsOutboundAdmissionNamespace must be a non-empty string'
        );
    });

    it('keeps closed mutation inventories owned by the contract module', async () => {
        const contracts = await import('@shared-server/rallar-system/client-state/mutation/client-mutation-contracts.ts');

        for (
            const [inventory, values] of [
                [
                    'CLIENT_MUTATION_OPERATIONS',
                    [
                        'upsertPrincipal',
                        'upsertInstance',
                        'connectSession',
                        'connectAuthorisedWsSession',
                        'heartbeatSession',
                        'disconnectSession',
                        'disconnectAuthorisedWsSession',
                        'expireSession'
                    ]
                ],
                ['CLIENT_PRINCIPAL_STATUSES', ['active', 'disabled', 'deleted']],
                ['CLIENT_INSTANCE_STATUSES', ['active', 'revoked', 'retired']],
                ['CLIENT_SESSION_STATUSES', ['active', 'disconnected', 'expired']],
                ['CLIENT_PRESENCE_STATES', ['online', 'offline', 'away', 'busy']],
                ['CLIENT_PLATFORMS', ['web', 'ios', 'android', 'desktop', 'server', 'unknown']],
                ['CLIENT_TRANSPORTS', ['ws', 'http', 'rtc', 'unknown']],
                [
                    'CLIENT_EVENT_TYPES',
                    [
                        'principal-created',
                        'principal-updated',
                        'principal-disabled',
                        'principal-deleted',
                        'instance-registered',
                        'instance-updated',
                        'instance-revoked',
                        'session-authenticated',
                        'session-connected',
                        'session-heartbeat',
                        'session-disconnected',
                        'session-expired'
                    ]
                ]
            ] as const
        ) {
            expect(contracts[inventory], inventory).toBeDefined();
            expect([...contracts[inventory]], inventory).toEqual(values);
        }
    });
});

function expectRejected(action: () => void, message: string): void {
    try {
        action();
        throw new Error('Expected client mutation rejection');
    }
    catch (error) {
        expect(error).toBeInstanceOf(ClientMutationRejectedError);
        expect(error).toMatchObject({
            name: 'ClientMutationRejectedError',
            code: 'client-mutation-rejected',
            status: 400,
            message
        });
    }
}

function validFacts(): ClientMutationFacts {
    return {
        traceId: 'trace-client-mutation-validation',
        nowEpochMs: 1_000,
        serviceId: 'client-state',
        wsOutboundAdmissionNamespace: TEST_WS_OUTBOUND_ADMISSION_NAMESPACE,
        eventId: 'event-1',
        commandHash: `sha256:${'0'.repeat(64)}`,
        attemptCount: 1,
        inboxRowNumber: 1,
        expireAtEpochMs: 2_000,
        disconnectedSessionRetentionMs: TEST_DISCONNECTED_SESSION_RETENTION_MS
    };
}

describe('client mutation computation determinism', () => {
    it('keeps pure compute and validation deterministic and side-effect free', () => {
        const command: ClientMutationCommand = deepFreeze({
            operation: 'upsertPrincipal',
            aggregateRef: clientMutationPrincipalRef('alice'),
            commandId: 'pure-command',
            requestId: 'pure-command',
            authority: validAuthority('upsertPrincipal'),
            facts: validFacts(),
            input: {
                username: 'alice',
                displayName: 'Alice',
                avatarUrl: null,
                status: null,
                authProvider: null,
                externalSubjectId: null,
                roles: [],
                metadata: {},
                lastSeenAtEpochMs: null,
                actorPrincipalId: null,
                actorSessionId: null,
                reason: null
            }
        });
        const read: ClientMutationRead = deepFreeze({
            authoritySession: validAuthoritySession(),
            idempotency: null,
            principal: null,
            instance: null,
            session: null,
            expiredSessionEntry: null,
            ticketGenerationVersion: null,
            snapshot: null,
            receiptEvent: null,
            audienceObservedAtEpochMs: command.facts.nowEpochMs,
            audienceGroupMemberships: [],
            partyMemberView: null,
            friendsPresence: null,
            viewWatchCleanup: null,
            audienceCoMemberSessions: []
        });
        const first = computeClientMutation({ command, read });
        const second = computeClientMutation({ command, read });
        assertClientMutationMatchesRecompute({ command, read, computed: first });
        assertClientMutationMatchesRecompute({ command, read, computed: second });
        expect(second).toEqual(first);
        expect(command).toEqual(deepFreeze(structuredClone(command)));
        expect(read).toEqual(deepFreeze(structuredClone(read)));
    });
});

describe('client mutation authority policy', () => {
    it('returns every independently discoverable authority issue without throwing', () => {
        const command = validPrincipalCommand();
        if (command.operation !== 'upsertPrincipal' || command.authority.kind !== 'issued-session') {
            throw new TypeError('Expected issued-session principal command');
        }
        const mismatchedCommand: ClientMutationCommand = {
            ...command,
            authority: {
                ...command.authority,
                operation: 'upsertInstance',
                applicationId: 'other-app',
                workspaceId: 'other-workspace',
                principalId: 'mallory',
                sessionId: 'mallory-session'
            },
            input: {
                ...command.input,
                actorPrincipalId: 'eve',
                actorSessionId: 'eve-session'
            }
        };
        const read: ClientMutationRead = {
            ...emptyClientMutationRead(),
            authoritySession: {
                ...validAuthoritySession(),
                clientId: 'bob',
                sessionId: 'bob-session',
                issuedAtEpochMs: 1,
                expiresAtEpochMs: command.facts.nowEpochMs + 8_000
            }
        };

        expect(
            validateClientMutationAuthorityPolicy(mismatchedCommand, read)
                .map(({ path }) => path)
        ).toEqual([
            'command.authority.operation',
            'command.authority.applicationId',
            'command.authority.workspaceId',
            'command.authority.principalId',
            'read.authoritySession.clientId',
            'read.authoritySession.sessionId',
            'read.authoritySession.issuedAtEpochMs',
            'read.authoritySession.expiresAtEpochMs',
            'command.input.actorPrincipalId',
            'command.input.actorSessionId'
        ]);
    });

    it('lets an authorised WebSocket disconnect end a session whose login was logged out or has expired', () => {
        const disconnect = disconnectCommand('authorised-disconnect', 'generation-1', 'disconnectAuthorisedWsSession');
        const afterLoginExpiry = atLoginExpiry(disconnect);

        expect(authorityIssuePaths(disconnect, { ...emptyRead(disconnect), authoritySession: null })).toEqual([]);
        expect(authorityIssuePaths(afterLoginExpiry, emptyRead(afterLoginExpiry))).toEqual([]);
    });

    it('refuses an authorised WebSocket disconnect whose stored login is not its authority\'s', () => {
        const disconnect = atLoginExpiry(
            disconnectCommand('authorised-disconnect', 'generation-1', 'disconnectAuthorisedWsSession')
        );
        const read = emptyRead(disconnect);
        if (read.authoritySession === null) {
            throw new TypeError('Expected an issued-session read');
        }
        const otherLogin = {
            ...read.authoritySession,
            clientId: 'bob',
            sessionId: 'bob-session',
            issuedAtEpochMs: 1,
            expiresAtEpochMs: 2
        };

        expect(authorityIssuePaths(disconnect, { ...read, authoritySession: otherLogin })).toEqual([
            'read.authoritySession.clientId',
            'read.authoritySession.sessionId',
            'read.authoritySession.issuedAtEpochMs',
            'read.authoritySession.expiresAtEpochMs'
        ]);
    });

    it('refuses every other issued-session mutation whose login was logged out or has expired', () => {
        const commands = [
            principalCommand(),
            instanceCommand(),
            connectCommand(),
            authorisedConnectOperationInput().command,
            heartbeatCommand(),
            disconnectCommand()
        ];

        for (const command of commands) {
            const afterLoginExpiry = atLoginExpiry(command);
            expect(authorityIssuePaths(command, { ...emptyRead(command), authoritySession: null }), command.operation)
                .toEqual(['read.authoritySession']);
            expect(authorityIssuePaths(afterLoginExpiry, emptyRead(afterLoginExpiry)), command.operation)
                .toEqual(['read.authoritySession.expiresAtEpochMs']);
        }
    });
});

function authorityIssuePaths(command: ClientMutationCommand, read: ClientMutationRead): readonly string[] {
    return validateClientMutationAuthorityPolicy(command, read).map(({ path }) => path);
}

/** The command executed at the instant its issued-session authority expires. */
function atLoginExpiry(command: ClientMutationCommand): ClientMutationCommand {
    if (command.authority.kind !== 'issued-session') {
        throw new TypeError('Expected an issued-session command');
    }
    return { ...command, facts: { ...command.facts, nowEpochMs: command.authority.sessionExpiresAtEpochMs } };
}
