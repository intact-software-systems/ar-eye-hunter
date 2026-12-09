import { describe, expect, expectTypeOf, it } from 'vitest';

import { assertGroupMutationCommand } from '@shared-server/rallar-system/group-state/mutation/command-validation/assert-group-mutation-command.ts';
import { type GroupMutationCommand } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import type { ConnectGroupPresenceSessionRequest, GroupJoinCodeResponse, HeartbeatGroupPresenceSessionRequest } from '@shared/api/state-types.ts';

import { RFC_7517_PRIVATE_D, RFC_7517_PUBLICATION_KEY } from '../../../../shared/api/group-presence/group-presence-publication-key-fixtures.ts';
import { createMutationCommand } from '../group-state-concurrency-test-fixtures.ts';

describe('group mutation command validation', () => {
    it('keeps create and update metadata readonly in the public command contract', () => {
        type CreateCommand = Extract<GroupMutationCommand, { operation: 'createGroup'; }>;
        type UpdateCommand = Extract<GroupMutationCommand, { operation: 'updateGroup'; }>;
        const mutateCreateMetadata = (command: CreateCommand): void => {
            // @ts-expect-error Public command metadata must remain readonly.
            command.input.metadata.reviewMutation = true;
        };
        const mutateUpdateMetadata = (command: UpdateCommand): void => {
            if (!command.input.metadata) {
                return;
            }
            // @ts-expect-error Public command metadata must remain readonly.
            command.input.metadata.reviewMutation = true;
        };

        expect(mutateCreateMetadata).toBeTypeOf('function');
        expect(mutateUpdateMetadata).toBeTypeOf('function');
    });

    it('makes generation identity mandatory and rejects caller-controlled command hashes', () => {
        expectTypeOf<ConnectGroupPresenceSessionRequest>()
            .toHaveProperty('generationId')
            .toEqualTypeOf<string>();
        expectTypeOf<HeartbeatGroupPresenceSessionRequest>()
            .toHaveProperty('generationId')
            .toEqualTypeOf<string>();
        expectTypeOf<ConnectGroupPresenceSessionRequest>().not.toHaveProperty('commandHash');
        expectTypeOf<GroupJoinCodeResponse>()
            .toHaveProperty('expiresAtEpochMs')
            .toEqualTypeOf<number>();

        const command = {
            ...createMutationCommand(),
            input: {
                displayName: 'After',
                actorPrincipalId: 'alice',
                actorSessionId: null,
                reason: null
            },
            commandHash: `sha256:${'0'.repeat(64)}`
        };
        expect(() => assertGroupMutationCommand(command)).toThrow(/command|key|hash/i);

        expect(() =>
            assertGroupMutationCommand(
                {
                    ...createMutationCommand(),
                    input: { ...createMutationCommand().input, unexpected: true }
                }
            )
        ).toThrow(/unexpected|key/i);

        expect(() =>
            assertGroupMutationCommand(
                createMutationCommand({
                    operation: 'rotateGroupJoinCode',
                    input: {
                        actorPrincipalId: 'alice',
                        actorSessionId: 'alice-session',
                        reason: null,
                        joinCode: null,
                        expiresAtEpochMs: null
                    }
                })
            )
        ).not.toThrow();
    });

    it('accepts the start-formation key row and rejects a payload outside it', () => {
        const startFormationInput = {
            actorPrincipalId: 'alice',
            actorSessionId: 'alice-session',
            reason: null,
            expectedFormationEpoch: null
        };

        expect(() =>
            assertGroupMutationCommand(
                createMutationCommand({
                    operation: 'startGroupFormation',
                    input: startFormationInput
                })
            )
        ).not.toThrow();

        expect(() =>
            assertGroupMutationCommand(
                {
                    ...createMutationCommand(),
                    operation: 'startGroupFormation',
                    input: { ...startFormationInput, expectedLayout: null }
                }
            )
        ).toThrow(/unexpected|key/i);
    });

    it('accepts a publication command naming a user topic and refuses one naming neither permission', () => {
        const command = {
            ...createMutationCommand(),
            operation: 'grantGroupPublication',
            targetPrincipalId: 'bob',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                topicId: 'room.feed',
                publish: false,
                subscribe: true
            }
        };

        expect(() => assertGroupMutationCommand(command)).not.toThrow();
        expect(() => assertGroupMutationCommand({ ...command, operation: 'revokeGroupPublication' })).not.toThrow();
        expect(() => assertGroupMutationCommand({ ...command, input: { ...command.input, subscribe: false } })).toThrow(
            /publish or subscribe/
        );
        expect(() => assertGroupMutationCommand({ ...command, input: { ...command.input, topicId: 'rallar.feed' } }))
            .toThrow(/reserved/i);
        expect(() => assertGroupMutationCommand({ ...command, input: { ...command.input, publish: 'yes' } })).toThrow(
            /boolean/
        );
    });

    it('accepts a topic subscription command naming a session, a user topic and a generation', () => {
        const command = {
            ...createMutationCommand(),
            operation: 'subscribeGroupTopic',
            sessionId: 'alice-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                topicId: 'room.feed',
                connectionGenerationId: 'alice-ws-generation-1'
            }
        };

        expect(() => assertGroupMutationCommand(command)).not.toThrow();
        expect(() => assertGroupMutationCommand({ ...command, operation: 'unsubscribeGroupTopic' })).not.toThrow();
        expect(() => assertGroupMutationCommand({ ...command, input: { ...command.input, connectionGenerationId: '' } }))
            .toThrow(/connectionGenerationId/);
        expect(() => assertGroupMutationCommand({ ...command, input: { ...command.input, topicId: 'rallar.feed' } }))
            .toThrow(/reserved/i);
        const { sessionId: _sessionId, ...sessionless } = command;
        expect(() => assertGroupMutationCommand(sessionless)).toThrow();
    });

    it('accepts presence commands without lifecycle fields', () => {
        expect(() =>
            assertGroupMutationCommand(
                createMutationCommand({
                    operation: 'connectPresence',
                    sessionId: 'presence-session',
                    input: {
                        actorPrincipalId: 'alice',
                        actorSessionId: 'alice-session',
                        reason: null,
                        principalId: 'alice',
                        generationId: 'presence-generation',
                        connectionGenerationId: 'presence-ws-generation',
                        publicationKey: null,
                        connectedAtEpochMs: null,
                        lastHeartbeatAtEpochMs: null,
                        expiresAtEpochMs: null
                    }
                })
            )
        ).not.toThrow();
    });

    it('refuses a presence command whose publication key is absent or carries a private member', () => {
        const command = createMutationCommand({
            operation: 'heartbeatPresence',
            sessionId: 'presence-session',
            input: {
                actorPrincipalId: 'alice',
                actorSessionId: 'alice-session',
                reason: null,
                principalId: 'alice',
                generationId: 'presence-generation',
                publicationKey: RFC_7517_PUBLICATION_KEY,
                lastHeartbeatAtEpochMs: null,
                expiresAtEpochMs: null
            }
        });
        const { publicationKey: _publicationKey, ...withoutKey } = command.input;
        const privateJwk = { ...RFC_7517_PUBLICATION_KEY.publicJwk, d: RFC_7517_PRIVATE_D };

        expect(() => assertGroupMutationCommand(command)).not.toThrow();
        expect(() => assertGroupMutationCommand({ ...command, input: withoutKey }))
            .toThrow('Group presence publicationKey is invalid: $: publicationKey is required.');
        expect(() =>
            assertGroupMutationCommand({
                ...command,
                input: { ...command.input, publicationKey: { ...RFC_7517_PUBLICATION_KEY, publicJwk: privateJwk } }
            })
        ).toThrow(/^Group presence publicationKey is invalid: \$\.publicJwk\.d/);
    });
});

describe('room checkpoint save commands', () => {
    const save = { expectedDirectorEpoch: 1, expectedRevision: 0, value: {} };
    const update = createMutationCommand();
    function validateCheckpointSave(roomCheckpoint: object | null): void {
        assertGroupMutationCommand({ ...update, input: { ...update.input, displayName: null, roomCheckpoint } });
    }

    it('accepts a checkpoint save with revision zero for the first write', () => {
        expect(() => validateCheckpointSave(save)).not.toThrow();
    });

    it.each(
        [
            ['null', null],
            ['missing revision', { expectedDirectorEpoch: 1, value: {} }],
            ['unknown field', { ...save, revision: 1 }],
            ['array value', { ...save, value: [] }],
            ['zero director epoch', { ...save, expectedDirectorEpoch: 0 }],
            ['negative revision', { ...save, expectedRevision: -1 }],
            ['fractional revision', { ...save, expectedRevision: 0.5 }],
            ['exhausted revision', { ...save, expectedRevision: Number.MAX_SAFE_INTEGER }]
        ] as const
    )('rejects a checkpoint save with %s', (_name, invalid) => {
        expect(() => validateCheckpointSave(invalid)).toThrow();
    });
});
