import {
    assertGroupMutationCommand
} from '@shared-server/rallar-system/group-state/mutation/command-validation/assert-group-mutation-command.ts';
import {
    validateGroupMutationRequest
} from '@shared-server/rallar-system/group-state/mutation/command-validation/group-mutation-request-validation.ts';
import { GROUPS_NAMESPACE } from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { describe, expect, it } from 'vitest';

import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createMutationCommand } from '../group-state-concurrency-test-fixtures.ts';
import { createTestGroupStateService } from '../group-state-test-runtime.ts';
import { groupRef, SCOPE } from './group-mutation-test-runtime.ts';

const LIMITS = [['displayName', 256], ['slug', 128], ['description', 4_096]] as const;
const ACTOR = { requestId: 'request-1', actorPrincipalId: 'alice', actorSessionId: 'alice-session' };
const ROOM = { groupId: 'room', displayName: 'Friday room', kind: 'room', createdByPrincipalId: 'alice' };

describe.each(LIMITS)('the %s of a group', (field, limit) => {
    it.each([['createGroup', ROOM], ['updateGroup', {}]] as const)('has at most its limit in a %s request', (operation, request) => {
        const listIssues = (text: string) => validateGroupMutationRequest(operation, { ...ACTOR, ...request, [field]: text }).map((issue) => issue.message);

        expect(listIssues('x'.repeat(limit))).toEqual([]);
        expect(listIssues('x'.repeat(limit + 1))).toEqual([`Group ${operation} ${field} must be at most ${limit} characters`]);
    });

    it('counts a character outside the basic plane once', () => {
        expect(validateGroupMutationRequest('updateGroup', { ...ACTOR, [field]: '🎲'.repeat(limit) })).toEqual([]);
        expect(validateGroupMutationRequest('updateGroup', { ...ACTOR, [field]: '🎲'.repeat(limit + 1) })).toHaveLength(1);
    });

    it('has at most its limit in a command of the server', () => {
        const command = createMutationCommand();
        const withText = (text: string) => ({ ...command, input: { ...command.input, [field]: text } });

        expect(() => assertGroupMutationCommand(withText('x'.repeat(limit)))).not.toThrow();
        expect(() => assertGroupMutationCommand(withText('x'.repeat(limit + 1)))).toThrow(
            new TypeError(`Group ${field} must be at most ${limit} characters`)
        );
    });
});

describe('a room that was stored with a longer name', () => {
    const longName = 'x'.repeat(300);

    it('is read, keeps the name when another field changes, and takes a new name within the limit', async () => {
        const runtime = await createRoomNamed(longName);
        const service = createService(runtime);
        const readRoom = async () => (await createTestGroupStateRepository(runtime).readSnapshot(groupRef('room')))?.group;

        expect((await readRoom())?.displayName).toBe(longName);
        await service.updateGroup(SCOPE, 'room', { actorPrincipalId: 'alice', requestId: 'describe', description: 'Chess' });
        expect(await readRoom()).toMatchObject({ displayName: longName, description: 'Chess' });
        await service.updateGroup(SCOPE, 'room', { actorPrincipalId: 'alice', requestId: 'rename', displayName: 'Chess room' });
        expect((await readRoom())?.displayName).toBe('Chess room');
    });
});

function createService(runtimeRepository: FakeRuntimeStateRepository) {
    let id = 0;
    return createTestGroupStateService({
        runtimeRepository,
        now: () => 2_000,
        randomId: () => `id-${++id}`,
        serviceId: 'group-service'
    });
}

async function createRoomNamed(displayName: string): Promise<FakeRuntimeStateRepository> {
    const runtime = new FakeRuntimeStateRepository();
    await createService(runtime).createGroup(SCOPE, {
        groupId: 'room',
        displayName: 'Friday room',
        kind: 'room',
        createdByPrincipalId: 'alice',
        requestId: 'create'
    });
    for (const [key, entry] of runtime.data) {
        if (key.startsWith(GROUPS_NAMESPACE)) {
            runtime.data.set(key, { ...entry, value: entry.value.replace('Friday room', displayName) });
        }
    }
    return runtime;
}
