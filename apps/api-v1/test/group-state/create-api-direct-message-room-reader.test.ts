import { expect, test } from 'bun:test';

import type { GroupLifecyclePolicyRead } from '@shared-server/rallar-system/group-state/persistence/group-lifecycle-policy-repository.ts';
import type { GroupLifecycleState, GroupPreActivationAppData } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import { toNormalizedGroupLifecyclePolicy } from '@shared/api/group-lifecycle/to-normalized-group-lifecycle-policy.ts';

import {
    createRtcSignalingRoom,
    RTC_SIGNALING_ROOM
} from '../../../../packages/tests/shared-server/rallar-system/communication/rtc-signaling-fixture.ts';
import { createApiDirectMessageRoomReader } from '../../src/group-state/create-api-direct-message-room-reader.ts';

const withData = (preActivationAppData: GroupPreActivationAppData): GroupLifecyclePolicyRead => ({
    status: 'present',
    policy: toNormalizedGroupLifecyclePolicy({ data: { preActivationAppData } })
});

test.each<[GroupLifecycleState, GroupLifecyclePolicyRead, GroupPreActivationAppData | undefined, number]>([
    ['active', withData('blocked-until-active'), undefined, 0],
    ['reconnecting', withData('blocked-until-active'), undefined, 0],
    ['forming', withData('blocked-until-active'), 'blocked-until-active', 1],
    ['connecting', withData('allowed'), 'allowed', 1],
    ['forming', { status: 'absent' }, 'allowed', 1],
    ['forming', { status: 'corrupt', reason: 'unreadable' }, 'blocked-until-active', 1]
])('a room that is %s with the policy %j reads as %s, with %i policy reads', async (stage, policy, expected, policyReads) => {
    const room = createRtcSignalingRoom();
    const snapshot = { ...room, group: { ...room.group, lifecycleState: stage } };
    let reads = 0;
    const readRoom = createApiDirectMessageRoomReader({
        readDated: async (read) => ({ value: await read(() => Promise.reject(new Error('No statement is made here.'))), sentAtMs: 7 }),
        snapshots: { readSnapshot: async () => snapshot },
        policies: {
            readLifecyclePolicy: async () => {
                reads += 1;
                return policy;
            }
        }
    });

    expect(await readRoom(RTC_SIGNALING_ROOM)).toEqual({ snapshot, currentAtMs: 7, preActivationAppData: expected });
    expect(reads).toBe(policyReads);
});
