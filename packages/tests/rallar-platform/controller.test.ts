import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import { expect, it } from 'vitest';
import { admittedPoint } from '../../../apps/rallar-platform/demo/marker.ts';
import { createAcceptedGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

it('accepts only a live controller in the full room scope with bounded coordinates', () => {
    const current = createAcceptedGroupSnapshotFixture(['display', 'phone']);
    const room = current.group;
    function accepts(workspaceId: string, senderId: string, x: number) {
        const raw = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId,
            route: newALRoute('app.controller.marker', room.groupId, 'marker'),
            scope: 'room',
            typeId: 'controller.marker.v1',
            resource: { x, y: 0 },
            options: { groupRef: { ...room, workspaceId } }
        });
        return admittedPoint({ room, current, message: { raw, senderId }, point: { x, y: 0 } });
    }
    expect(accepts(room.workspaceId, 'phone', 100)).toBe(true);
    expect(accepts('other', 'phone', 50)).toBe(false);
    expect(accepts(room.workspaceId, 'display', 50)).toBe(false);
    expect(accepts(room.workspaceId, 'outsider', 50)).toBe(false);
    for (const x of [-1, NaN, 0.5, 101]) {
        expect(accepts(room.workspaceId, 'phone', x)).toBe(false);
    }
});
