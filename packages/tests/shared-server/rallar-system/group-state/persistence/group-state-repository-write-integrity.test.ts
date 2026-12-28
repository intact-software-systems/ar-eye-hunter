import {
    describe,
    expect,
    it
} from 'vitest';

import { type GroupMutationFacts, type GroupMutationRead } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { computeGroupMutation } from '@shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts';
import { validateGroupMutation } from '@shared-server/rallar-system/group-state/mutation/state-validation/validate-group-mutation.ts';
import { groupStateMemberStorageKey } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-storage-key.ts';
import {
    groupStatePresenceAdmissionStorageKey,
    groupStatePresenceSessionStorageKey
} from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { resolveGroupLifecyclePolicyPreset } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import type { GroupPresenceSession } from '@shared/api/group-types.ts';

import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import {
    admissionFor,
    createMutationCommand,
    createMutationFacts,
    createMutationRead,
    groupAdmissionStorageKey,
    memberFor,
    requireMutationGroupAndActor
} from '../group-state-concurrency-test-fixtures.ts';
import {
    groupMemberStorageKey,
    groupRef,
    groupSessionStorageKey,
    groupStorageKey,
    presenceFor,
    SCOPE,
    storedEntry
} from '../mutation/group-mutation-test-runtime.ts';
import { createService, seedOpenGroup } from '../presence/group-presence-test-runtime.ts';

describe('convergent group and presence state', () => {
    it('binds mutation write candidates to the exact command target', () => {
        const command = createMutationCommand({
            operation: 'setGroupMemberRole',
            targetPrincipalId: 'bob',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                role: 'admin'
            }
        });
        const bob = memberFor('bob');
        const base = createMutationRead();
        requireMutationGroupAndActor(base);
        const read: GroupMutationRead = {
            ...base,
            group: storedEntry(groupStorageKey(), { ...base.group.value, activeMemberCount: 2 }),
            activeMemberPrincipalIds: null,
            activeMembers: [base.actorMember, bob],
            lifecyclePolicy: { status: 'present', policy: resolveGroupLifecyclePolicyPreset('optimistic') },
            targetMember: bob,
            targetMemberEntry: storedEntry(groupMemberStorageKey('bob'), bob)
        };
        const facts = createMutationFacts();
        const computed = computeGroupMutation({ command, read, facts });
        if (computed.outcome !== 'write' || computed.guard.kind !== 'group') {
            throw new Error('Expected write');
        }
        const wrongMember = {
            ...computed.members[0]!,
            principalId: 'charlie'
        };
        const malformed = {
            ...computed,
            members: [wrongMember],
            guard: {
                ...computed.guard,
                value: { ...computed.guard.value, activeMemberCount: 3 }
            }
        };

        expect(
            validateGroupMutation({
                command,
                read,
                facts,
                computed: malformed
            }).map((issue) => issue.path)
        ).toEqual(expect.arrayContaining([
            'computed.members.0.principalId',
            'computed.guard.value.activeMemberCount'
        ]));
    });

    it('binds heartbeat and disconnect read principals independently from corrupt rows', () => {
        const bob = memberFor('bob');
        const session = presenceFor('bob', 'alice-session', 'generation-1');
        const admission = admissionFor('bob', [
            {
                sessionId: session.sessionId,
                generationId: session.generationId,
                generationVersion: session.generationVersion,
                connectedAtEpochMs: session.connectedAtEpochMs
            }
        ]);
        const corruptRead: GroupMutationRead = {
            ...createMutationRead(),
            targetMember: bob,
            targetMemberEntry: storedEntry(groupMemberStorageKey('bob'), bob),
            targetPresence: storedEntry(groupSessionStorageKey('alice-session'), session),
            targetAdmission: storedEntry(groupAdmissionStorageKey('bob'), admission)
        };
        const publicFacts = createMutationFacts();
        const heartbeat = createMutationCommand({
            operation: 'heartbeatPresence',
            sessionId: 'alice-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                principalId: null,
                generationId: 'generation-1',
                publicationKey: null,
                lastHeartbeatAtEpochMs: 2_000,
                expiresAtEpochMs: 10_000
            }
        });
        const disconnect = createMutationCommand({
            operation: 'disconnectPresence',
            sessionId: 'alice-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                principalId: null,
                generationId: 'generation-1',
                generationVersion: null,
                observedExpiresAtEpochMs: null,
                disconnectedAtEpochMs: 2_000,
                lastHeartbeatAtEpochMs: null,
                expiresAtEpochMs: null
            }
        });
        const internalDisconnect = createMutationCommand({
            ...disconnect,
            commandId: 'cleanup-command',
            requestId: 'cleanup-command',
            input: {
                ...disconnect.input,
                principalId: 'alice',
                actorPrincipalId: null,
                actorSessionId: null
            }
        });
        const internalFacts: GroupMutationFacts = {
            ...publicFacts,
            internalAuthority: 'session-cleanup',
            authenticatedAuthority: null
        };

        for (
            const [label, command, facts] of [
                ['public heartbeat', heartbeat, publicFacts],
                ['public disconnect', disconnect, publicFacts],
                ['internal disconnect', internalDisconnect, internalFacts]
            ] as const
        ) {
            expect(() => computeGroupMutation({ command, read: corruptRead, facts }), label).toThrow(
                /command slot identity|command principal|canonical principal/i
            );
        }
    });

    it.each(['heartbeat', 'disconnect'] as const)(
        'reads %s member and admission slots only from the authenticated command principal',
        async (operation) => {
            const runtime = new GroupBarrierRepository();
            const nowEpochMs = Date.now();
            const groupId = 'trusted-heartbeat-slot-room';
            const sessionId = 'alice-trusted-slot-session';
            const generationId = 'alice-trusted-slot-generation';
            const service = createService({ runtimeRepository: runtime, nowEpochMs, attemptCount: 1, injectedRandomId: undefined, timing: undefined });
            await seedOpenGroup(runtime, groupId);
            await service.connectPresenceSession(SCOPE, groupId, sessionId, {
                principalId: 'alice',
                generationId,
                publicationKey: null,
                connectionGenerationId: `ws-${generationId}`,
                connectedAtEpochMs: nowEpochMs - 1_000,
                lastHeartbeatAtEpochMs: nowEpochMs - 1_000,
                expiresAtEpochMs: nowEpochMs + 60_000,
                actorPrincipalId: 'alice',
                actorSessionId: sessionId,
                requestId: 'seed-trusted-slot-session'
            });
            const sessionKey = groupStatePresenceSessionStorageKey({
                ...groupRef(groupId),
                sessionId
            });
            const storedSession = await runtime.findEntry('group-state:sessions', sessionKey);
            if (!storedSession) {
                throw new Error('Expected stored session');
            }
            await runtime.upsert(
                {
                    namespace: 'group-state:sessions',
                    key: sessionKey,
                    value: JSON.stringify({
                        ...(JSON.parse(storedSession.value) as GroupPresenceSession),
                        principalId: 'candidate-principal'
                    }),
                    expireAtTimestamp: storedSession.expireAtTimestamp
                }
            );
            runtime.entryReadKeys = [];

            const mutation = operation === 'heartbeat'
                ? service.heartbeatPresenceSession(SCOPE, groupId, sessionId, {
                    generationId,
                    publicationKey: null,
                    lastHeartbeatAtEpochMs: nowEpochMs,
                    expiresAtEpochMs: nowEpochMs + 61_000,
                    actorPrincipalId: 'alice',
                    actorSessionId: sessionId,
                    requestId: 'trusted-slot-heartbeat'
                })
                : service.disconnectPresenceSession(SCOPE, groupId, sessionId, {
                    generationId,
                    connectionGenerationId: `ws-${generationId}`,
                    disconnectedAtEpochMs: nowEpochMs,
                    actorPrincipalId: 'alice',
                    actorSessionId: sessionId,
                    requestId: 'trusted-slot-disconnect'
                });
            await expect(mutation).rejects.toThrow(
                /presence principal|command principal|canonical principal/i
            );

            expect(runtime.entryReadKeys).toContain(
                groupStateMemberStorageKey({
                    ...groupRef(groupId),
                    principalId: 'alice'
                })
            );
            expect(runtime.entryReadKeys).toContain(
                groupStatePresenceAdmissionStorageKey({
                    ...groupRef(groupId),
                    principalId: 'alice'
                })
            );
            expect(runtime.entryReadKeys).not.toContain(
                groupStateMemberStorageKey({
                    ...groupRef(groupId),
                    principalId: 'candidate-principal'
                })
            );
            expect(runtime.entryReadKeys).not.toContain(
                groupStatePresenceAdmissionStorageKey({
                    ...groupRef(groupId),
                    principalId: 'candidate-principal'
                })
            );
        }
    );

    it('rejects one authority session referenced by different principal admissions', () => {
        const base = createMutationRead();
        const group = {
            ...base.group!.value,
            metadata: {
                rallarDirector: {
                    version: 1,
                    mode: 'appointed-spa',
                    sessionId: 'shared-session',
                    principalId: 'director',
                    epoch: 1,
                    appointedAtEpochMs: 1_000,
                    heartbeatTtlMs: 5_000
                }
            }
        };
        const admitted = {
            sessionId: 'shared-session',
            generationId: 'generation-1',
            generationVersion: 1_000,
            connectedAtEpochMs: 1_000
        } as const;
        const directorSession = presenceFor('director', 'shared-session', 'generation-1');
        const read: GroupMutationRead = {
            ...base,
            group: storedEntry(groupStorageKey(), group),
            authorityAdmission: storedEntry(
                groupAdmissionStorageKey('alice'),
                admissionFor('alice', [admitted])
            ),
            directorAdmission: storedEntry(
                groupAdmissionStorageKey('director'),
                admissionFor('director', [admitted])
            ),
            authorityPresenceSessions: [directorSession],
            authorityPresenceSessionEntries: [
                storedEntry(groupSessionStorageKey('shared-session'), directorSession)
            ]
        };
        const command = createMutationCommand({
            operation: 'appointDirector',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                heartbeatTtlMs: 5_000
            }
        });

        expect(() =>
            computeGroupMutation({
                command,
                read,
                facts: createMutationFacts()
            })
        ).toThrow(/multiple principals|different principal admissions|duplicated authority/i);
    });
});
