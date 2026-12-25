import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { UpdateGroupRequest } from '@shared/api/state-types.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import { expect, it } from 'vitest';

import { GroupBarrierRepository } from '../group-barrier-repository.ts';
import { createService, seedOpenGroup } from '../presence/group-presence-test-runtime.ts';
import { SCOPE } from './group-mutation-test-runtime.ts';
import { computeDescriptorMutation, requireWrite } from './group-publication-grant-test-runtime.ts';

const GROUP_ID = 'court';
const NOW_EPOCH_MS = Date.now();
const OWNER = { actorPrincipalId: 'alice', actorSessionId: 'alice-session' };

it.each([2, 8, 32])('tells each of %i members once when their room is archived', async (memberCount) => {
    const { runtime, members } = await seedRoom(memberCount);
    expect(await readAccessNotices(runtime, toStatusUpdate('archived'))).toEqual(members);
});

it('tells each member once when their room is deleted', async () => {
    const { runtime, members } = await seedRoom(8);
    expect(await readAccessNotices(runtime, toStatusUpdate('deleted'))).toEqual(members);
});

it('tells only the member that another one removed', async () => {
    const { runtime } = await seedRoom(8);
    const descriptor = mutationDescriptor({
        operation: 'removeGroupMember',
        scope: SCOPE,
        groupId: GROUP_ID,
        targetPrincipalId: 'member-1',
        request: { ...OWNER, requestId: 'remove' }
    });
    expect(await readAccessNotices(runtime, descriptor)).toEqual(['member-1']);
});

it('tells no member of a change that keeps the room as it is', async () => {
    const { runtime } = await seedRoom(2);
    const rename = mutationDescriptor({
        operation: 'updateGroup',
        scope: SCOPE,
        groupId: GROUP_ID,
        request: { ...OWNER, requestId: 'rename', displayName: 'New court' }
    });
    expect(await readAccessNotices(runtime, rename)).toEqual([]);
});

async function seedRoom(memberCount: number): Promise<Readonly<{ runtime: GroupBarrierRepository; members: readonly string[]; }>> {
    const runtime = new GroupBarrierRepository();
    await seedOpenGroup(runtime, GROUP_ID);
    const service = createService({ runtimeRepository: runtime, nowEpochMs: NOW_EPOCH_MS, attemptCount: 1, injectedRandomId: undefined, timing: undefined });
    await service.updateGroup(SCOPE, GROUP_ID, { ...OWNER, requestId: 'capacity', maxMembers: 64 });
    const joined = Array.from({ length: memberCount - 1 }, (_, index) => `member-${index + 1}`);
    for (const actorPrincipalId of joined) {
        await service.joinGroup(SCOPE, GROUP_ID, { actorPrincipalId, requestId: `join-${actorPrincipalId}` });
    }
    return { runtime, members: ['alice', ...joined].sort() };
}

function toStatusUpdate(status: UpdateGroupRequest['status']): ReturnType<typeof mutationDescriptor> {
    return mutationDescriptor({ operation: 'updateGroup', scope: SCOPE, groupId: GROUP_ID, request: { ...OWNER, requestId: `status-${status}`, status } });
}

/** The principals the write tells to read their access again, one entry per outbox row. */
async function readAccessNotices(
    runtime: GroupBarrierRepository,
    descriptor: ReturnType<typeof mutationDescriptor>
): Promise<readonly (string | null)[]> {
    const { computed } = await computeDescriptorMutation({ runtime, actorPrincipalId: OWNER.actorPrincipalId, descriptor, nowEpochMs: NOW_EPOCH_MS });
    return requireWrite(computed).outboxWrites
        .map((write) => decodePersistedALMessage(write.entry.resource))
        .filter((message) => message.payload.typeId === AppTopics.viewInvalidated)
        .map(decodeViewInvalidationMessage)
        .filter((notice) => notice.resource === 'room-access')
        .map((notice) => notice.principalId);
}
