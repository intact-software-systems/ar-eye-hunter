import {
    validateGroupMutationRequest,
    validateGroupPresenceMutationRequest
} from '@shared-server/rallar-system/group-state/mutation/command-validation/group-mutation-request-validation.ts';
import { GroupMutationRejectedError } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { describe, expect, it } from 'vitest';

const JOIN_CODE_REQUEST = {
    requestId: 'join-code-request',
    actorPrincipalId: 'owner-1',
    actorSessionId: 'owner-session'
};

describe('group mutation request validation', () => {
    it('reports uninspectable values and sparse arrays as input issues without throwing', () => {
        const request = { requestId: 'request', actorPrincipalId: 'actor', actorSessionId: 'session' };
        const unreadable = Object.defineProperty({}, 'displayName', {
            enumerable: true,
            get() {
                throw new Error('unreadable');
            }
        });
        for (const metadata of [unreadable, Array(1)]) {
            expect(validateGroupMutationRequest('updateGroup', { ...request, metadata })).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        }
    });
    it('a grant naming neither permission is refused', () => {
        const request = {
            topicId: 'room.feed',
            publish: false,
            subscribe: false,
            actorPrincipalId: 'owner-1',
            actorSessionId: 'owner-session',
            requestId: 'grant-request'
        };

        for (const operation of ['grantGroupPublication', 'revokeGroupPublication'] as const) {
            expect(validateGroupMutationRequest(operation, { ...request, subscribe: true })).toEqual([]);
            expect(validateGroupMutationRequest(operation, request).map((issue) => issue.message)).toEqual([
                `Group ${operation} request must name publish or subscribe`
            ]);
        }
        const { publish: _publish, ...withoutPublish } = request;
        expect(
            validateGroupMutationRequest('grantGroupPublication', { ...withoutPublish, subscribe: 'yes' })
                .map((issue) => issue.message)
        ).toEqual([
            'Group grantGroupPublication publish must be a boolean',
            'Group grantGroupPublication subscribe must be a boolean'
        ]);
    });

    it('an empty connectionGenerationId and a reserved topic are refused', () => {
        const request = {
            topicId: 'room.feed',
            connectionGenerationId: 'ws-generation-1',
            actorPrincipalId: 'bob',
            actorSessionId: 'bob-session',
            requestId: 'subscribe-request'
        };

        for (const operation of ['subscribeGroupTopic', 'unsubscribeGroupTopic'] as const) {
            expect(validateGroupMutationRequest(operation, request)).toEqual([]);
            expect(validateGroupMutationRequest(operation, { ...request, connectionGenerationId: '' }).map((issue) => issue.message))
                .toEqual([`Group ${operation} connectionGenerationId must be a non-empty string`]);
            expect(validateGroupMutationRequest(operation, { ...request, topicId: 'rallar.feed' }).map((issue) => issue.message))
                .toEqual([`Group ${operation} topicId is invalid: Rallar WS topic is reserved: rallar.feed.`]);
            expect(validateGroupMutationRequest(operation, { ...request, principalId: 'bob' }).map((issue) => issue.message))
                .toEqual([`Group ${operation} request has unexpected key: principalId`]);
        }
    });

    it('a reserved topic id is refused', () => {
        const request = { publish: true, subscribe: false, actorPrincipalId: 'owner-1', actorSessionId: 'owner-session', requestId: 'grant-request' };

        for (const topicId of ['rallar.feed', 'feed', '', 'room.feed/../x']) {
            expect(validateGroupMutationRequest('grantGroupPublication', { ...request, topicId }), topicId).not.toEqual([]);
        }
        expect(
            validateGroupMutationRequest('grantGroupPublication', { ...request, topicId: 'rallar.feed' })
                .map((issue) => issue.message)
        ).toEqual([
            'Group grantGroupPublication topicId is invalid: Rallar WS topic is reserved: rallar.feed.'
        ]);
    });

    it('returns all independent external-input issues without throwing', () => {
        const issues = validateGroupMutationRequest('updateGroup', { displayName: '', maxMembers: -1 });
        expect(issues).toEqual([
            new TypeError('Group updateGroup requestId must be a non-empty string'),
            new TypeError('Group updateGroup actorPrincipalId must be a non-empty string'),
            new TypeError('Group updateGroup actorSessionId must be a non-empty string'),
            new TypeError('Group updateGroup displayName must be a non-empty string'),
            new TypeError('Group updateGroup maxMembers must be a positive safe integer')
        ]);
    });
    it('rejects missing required and unexpected aggregate request keys with exact TypeErrors', () => {
        const missingRequestId = () =>
            validateGroupMutationRequest('updateGroup', {
                displayName: 'After',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session'
            });
        expect(missingRequestId()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(missingRequestId().map((issue) => issue.message)).toContain('Group updateGroup requestId must be a non-empty string');

        const missingGroupId = () =>
            validateGroupMutationRequest('createGroup', {
                displayName: 'Created group',
                kind: 'room',
                createdByPrincipalId: 'owner-1',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                requestId: 'create-request'
            });
        expect(missingGroupId()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(missingGroupId().map((issue) => issue.message)).toContain('Group createGroup groupId must be a non-empty string');

        const unexpectedKey = () =>
            validateGroupMutationRequest('updateGroup', {
                displayName: 'After',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                requestId: 'update-request',
                unexpected: true
            });
        expect(unexpectedKey()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(unexpectedKey().map((issue) => issue.message)).toContain('Group updateGroup request has unexpected key: unexpected');
    });

    it('bounds room capacity at 1024 for create and update and the body group id at 128 characters', () => {
        const actor = { createdByPrincipalId: 'owner-1', actorPrincipalId: 'owner-1', actorSessionId: 'owner-session' };
        const createWith = (fields: object) =>
            validateGroupMutationRequest('createGroup', {
                ...actor,
                groupId: 'room-1',
                displayName: 'Created group',
                kind: 'room',
                requestId: 'create-request',
                ...fields
            }).map((issue) => issue.message);
        const updateWith = (fields: object) =>
            validateGroupMutationRequest('updateGroup', { ...actor, requestId: 'update-request', ...fields })
                .map((issue) => issue.message);

        expect(createWith({ maxMembers: 1024 })).not.toContain('Group createGroup maxMembers must be at most 1024');
        expect(createWith({ maxMembers: 1025 })).toContain('Group createGroup maxMembers must be at most 1024');
        expect(updateWith({ maxMembers: 1024 })).not.toContain('Group updateGroup maxMembers must be at most 1024');
        expect(updateWith({ maxMembers: 1025 })).toContain('Group updateGroup maxMembers must be at most 1024');

        expect(createWith({ groupId: 'g'.repeat(128) }))
            .not.toContain('Group createGroup groupId must be at most 128 characters');
        expect(createWith({ groupId: 'g'.repeat(129) }))
            .toContain('Group createGroup groupId must be at most 128 characters');
    });

    // The lifecycle request rows exclude the criterion fence keys entirely, so
    // a principal request arrives without them and must validate cleanly.
    it.each([
        'planGroupLayout' as const,
        'activateGroup' as const,
        'reconfigureGroup' as const
    ])('accepts a fence-less principal %s request', (operation) => {
        expect(validateGroupMutationRequest(operation, {
            actorPrincipalId: 'owner-1',
            actorSessionId: 'owner-session',
            requestId: `${operation}-request`
        })).toEqual([]);
    });

    it('rejects a principal lifecycle request that spells a fence key', () => {
        const fenceKey = () =>
            validateGroupMutationRequest('activateGroup', {
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                requestId: 'fenced-activate',
                expectedFormationEpoch: 3
            });
        expect(fenceKey()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(fenceKey().map((issue) => issue.message)).toContain('Group activateGroup request has unexpected key: expectedFormationEpoch');
    });

    it('accepts only canonical reconfigure landing values', () => {
        expect(validateGroupMutationRequest('reconfigureGroup', {
            actorPrincipalId: 'owner-1',
            actorSessionId: 'owner-session',
            requestId: 'reconfigure-apply',
            landing: 'apply'
        })).toEqual([]);

        const invalidLanding = () =>
            validateGroupMutationRequest('reconfigureGroup', {
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                requestId: 'reconfigure-invalid',
                landing: 'later'
            });
        expect(invalidLanding()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(invalidLanding().map((issue) => issue.message)).toContain('Group reconfigureGroup landing is invalid');
    });

    it('requires non-empty authenticated actor identity on group mutation requests', () => {
        const missingPrincipal = () =>
            validateGroupMutationRequest('updateGroup', {
                displayName: 'After',
                actorSessionId: 'owner-session',
                requestId: 'missing-principal'
            });
        expect(missingPrincipal()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(missingPrincipal().map((issue) => issue.message)).toContain('Group updateGroup actorPrincipalId must be a non-empty string');

        const emptyPrincipal = () =>
            validateGroupMutationRequest('updateGroup', {
                displayName: 'After',
                actorPrincipalId: '',
                actorSessionId: 'owner-session',
                requestId: 'empty-principal'
            });
        expect(emptyPrincipal()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(emptyPrincipal().map((issue) => issue.message)).toContain('Group updateGroup actorPrincipalId must be a non-empty string');

        const missingSession = () =>
            validateGroupMutationRequest('updateGroup', {
                displayName: 'After',
                actorPrincipalId: 'owner-1',
                requestId: 'missing-session'
            });
        expect(missingSession()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(missingSession().map((issue) => issue.message)).toContain('Group updateGroup actorSessionId must be a non-empty string');

        const emptySession = () =>
            validateGroupMutationRequest('updateGroup', {
                displayName: 'After',
                actorPrincipalId: 'owner-1',
                actorSessionId: '',
                requestId: 'empty-session'
            });
        expect(emptySession()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(emptySession().map((issue) => issue.message)).toContain('Group updateGroup actorSessionId must be a non-empty string');
    });

    it('preserves omitted optional fields on accepted group mutation requests', () => {
        const request = Object.freeze({
            displayName: 'After',
            actorPrincipalId: 'owner-1',
            actorSessionId: 'owner-session',
            requestId: 'minimal-update'
        });

        expect(validateGroupMutationRequest('updateGroup', request)).toEqual([]);
        expect(request).toEqual({
            displayName: 'After',
            actorPrincipalId: 'owner-1',
            actorSessionId: 'owner-session',
            requestId: 'minimal-update'
        });
        expect(Object.hasOwn(request, 'reason')).toBe(false);
        expect(Object.hasOwn(request, 'traceId')).toBe(false);
    });

    it.each(
        [
            ['eleven letters and digits', 'ABCDEFGHIJ1'],
            ['spaces around eleven', '  abcdefghij1  '],
            ['separators that the stored code drops', 'ab-cd-ef-gh-1'],
            ['no letter or digit', '-'.repeat(24)]
        ] as const
    )('refuses a custom join code with fewer than 12 letters or digits: %s', (_case, joinCode) => {
        expect(validateGroupMutationRequest('rotateGroupJoinCode', { ...JOIN_CODE_REQUEST, joinCode })).toEqual([
            new TypeError('Group rotateGroupJoinCode joinCode must have at least 12 letters A-Z or digits')
        ]);
    });

    it.each(
        [
            ['a rotation to 12 letters and digits', 'rotateGroupJoinCode', { joinCode: 'ABCDEFGHIJ12' }],
            ['a rotation to 12 with separators', 'rotateGroupJoinCode', { joinCode: ' abcd-efgh-ij12 ' }],
            ['a rotation that lets the server generate the code', 'rotateGroupJoinCode', {}],
            ['a join with a shorter code set earlier', 'joinGroup', { joinCode: 'OLD1' }]
        ] as const
    )('accepts %s', (_case, operation, input) => {
        expect(validateGroupMutationRequest(operation, { ...JOIN_CODE_REQUEST, ...input })).toEqual([]);
    });

    it('requires presence generation identity while preserving optional omission', () => {
        const missingGeneration = () =>
            validateGroupPresenceMutationRequest('heartbeatPresence', {
                requestId: 'missing-generation',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session'
            });
        expect(missingGeneration()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(missingGeneration().map((issue) => issue.message)).toContain('Group heartbeatPresence generationId must be a non-empty string');

        const emptyGeneration = () =>
            validateGroupPresenceMutationRequest('heartbeatPresence', {
                requestId: 'empty-generation',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                generationId: ''
            });
        expect(emptyGeneration()).toEqual(expect.arrayContaining([expect.any(TypeError)]));
        expect(emptyGeneration().map((issue) => issue.message)).toContain('Group heartbeatPresence generationId must be a non-empty string');

        const minimalHeartbeat = Object.freeze({ generationId: 'generation-1', publicationKey: null });
        expect(validateGroupPresenceMutationRequest('heartbeatPresence', minimalHeartbeat)).toEqual([]);
        expect(minimalHeartbeat).toEqual({ generationId: 'generation-1', publicationKey: null });
        expect(Object.hasOwn(minimalHeartbeat, 'lastHeartbeatAtEpochMs')).toBe(false);
        expect(Object.hasOwn(minimalHeartbeat, 'expiresAtEpochMs')).toBe(false);
    });

    it('requires a presence connect to name the WebSocket connection generation it belongs to', () => {
        const connect = {
            requestId: 'connect-without-connection-generation',
            actorPrincipalId: 'owner-1',
            actorSessionId: 'owner-session',
            principalId: 'owner-1',
            generationId: 'generation-1',
            publicationKey: null
        };
        expect(validateGroupPresenceMutationRequest('connectPresence', connect).map((issue) => issue.message)).toEqual([
            'Group connectPresence connectionGenerationId must be a non-empty string'
        ]);
        expect(
            validateGroupPresenceMutationRequest('connectPresence', { ...connect, connectionGenerationId: '' })
                .map((issue) => issue.message)
        ).toEqual(['Group connectPresence connectionGenerationId must be a non-empty string']);
        expect(validateGroupPresenceMutationRequest('connectPresence', { ...connect, connectionGenerationId: 'ws-1' }))
            .toEqual([]);
        expect(
            validateGroupPresenceMutationRequest('heartbeatPresence', {
                generationId: 'generation-1',
                publicationKey: null,
                connectionGenerationId: 'ws-1'
            }).map((issue) => issue.message)
        ).toEqual(['Group heartbeatPresence request has unexpected key: connectionGenerationId']);
    });

    it('accepts a presence drain that names its generation, and nothing a lease or key would carry', () => {
        const drain = {
            requestId: 'drain-request',
            actorPrincipalId: 'owner-1',
            actorSessionId: 'owner-session',
            principalId: 'owner-1',
            generationId: 'generation-1'
        };
        expect(validateGroupMutationRequest('drainPresence', drain)).toEqual([]);
        expect(
            validateGroupMutationRequest('drainPresence', { requestId: 'drain-request' }).map((issue) => issue.message)
        ).toContain('Group drainPresence generationId must be a non-empty string');
        for (const key of ['publicationKey', 'lastHeartbeatAtEpochMs', 'expiresAtEpochMs', 'disconnectedAtEpochMs']) {
            expect(
                validateGroupMutationRequest('drainPresence', { ...drain, [key]: null }).map((issue) => issue.message)
            ).toContain(`Group drainPresence request has unexpected key: ${key}`);
        }
    });

    it('rejects reversed connect timestamps with exact domain errors', () => {
        const heartbeatBeforeConnect = () =>
            validateGroupPresenceMutationRequest('connectPresence', {
                requestId: 'connect-heartbeat-before-connect',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                principalId: 'owner-1',
                generationId: 'generation-1',
                connectionGenerationId: 'ws-1',
                connectedAtEpochMs: 2_000,
                lastHeartbeatAtEpochMs: 1_999,
                expiresAtEpochMs: 3_000
            });
        expect(heartbeatBeforeConnect()).toEqual(expect.arrayContaining([expect.any(GroupMutationRejectedError)]));
        expect(heartbeatBeforeConnect().map((issue) => issue.message)).toContain(
            'Group connectPresence lastHeartbeatAtEpochMs must not predate connectedAtEpochMs'
        );

        const expiryBeforeHeartbeat = () =>
            validateGroupPresenceMutationRequest('connectPresence', {
                requestId: 'connect-expiry-before-heartbeat',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                principalId: 'owner-1',
                generationId: 'generation-1',
                connectionGenerationId: 'ws-1',
                connectedAtEpochMs: 1_000,
                lastHeartbeatAtEpochMs: 2_000,
                expiresAtEpochMs: 1_999
            });
        expect(expiryBeforeHeartbeat()).toEqual(expect.arrayContaining([expect.any(GroupMutationRejectedError)]));
        expect(expiryBeforeHeartbeat().map((issue) => issue.message)).toContain(
            'Group connectPresence expiresAtEpochMs must not predate lastHeartbeatAtEpochMs'
        );
    });

    it('rejects reversed heartbeat timestamps with the exact domain error', () => {
        const expiryBeforeHeartbeat = () =>
            validateGroupPresenceMutationRequest('heartbeatPresence', {
                requestId: 'heartbeat-expiry-before-heartbeat',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                generationId: 'generation-1',
                lastHeartbeatAtEpochMs: 2_000,
                expiresAtEpochMs: 1_999
            });
        expect(expiryBeforeHeartbeat()).toEqual(expect.arrayContaining([expect.any(GroupMutationRejectedError)]));
        expect(expiryBeforeHeartbeat().map((issue) => issue.message)).toContain(
            'Group heartbeatPresence expiresAtEpochMs must not predate lastHeartbeatAtEpochMs'
        );
    });

    it('rejects reversed disconnect timestamps with exact domain errors', () => {
        const disconnectBeforeHeartbeat = () =>
            validateGroupPresenceMutationRequest('disconnectPresence', {
                requestId: 'disconnect-before-heartbeat',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                generationId: 'generation-1',
                disconnectedAtEpochMs: 1_999,
                lastHeartbeatAtEpochMs: 2_000,
                expiresAtEpochMs: 3_000
            });
        expect(disconnectBeforeHeartbeat()).toEqual(expect.arrayContaining([expect.any(GroupMutationRejectedError)]));
        expect(disconnectBeforeHeartbeat().map((issue) => issue.message)).toContain(
            'Group disconnectPresence disconnectedAtEpochMs must not predate lastHeartbeatAtEpochMs'
        );

        const expiryBeforeHeartbeat = () =>
            validateGroupPresenceMutationRequest('disconnectPresence', {
                requestId: 'disconnect-expiry-before-heartbeat',
                actorPrincipalId: 'owner-1',
                actorSessionId: 'owner-session',
                generationId: 'generation-1',
                disconnectedAtEpochMs: 3_000,
                lastHeartbeatAtEpochMs: 2_000,
                expiresAtEpochMs: 1_999
            });
        expect(expiryBeforeHeartbeat()).toEqual(expect.arrayContaining([expect.any(GroupMutationRejectedError)]));
        expect(expiryBeforeHeartbeat().map((issue) => issue.message)).toContain(
            'Group disconnectPresence expiresAtEpochMs must not predate lastHeartbeatAtEpochMs'
        );
    });
});
