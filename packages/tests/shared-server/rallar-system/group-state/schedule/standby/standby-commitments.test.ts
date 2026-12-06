import { changeStandbyCommitment } from '@shared-server/rallar-system/group-state/schedule/standby/standby-commitments.ts';
import { describe, expect, it } from 'vitest';

const a = { applicationId: 'app', workspaceId: 'club', groupId: 'A' };
const b = { ...a, groupId: 'B' };
const c = { ...a, groupId: 'C' };
const empty = { queue: null, seat: null };

describe('one standby queue and one live seat per player in a workspace', () => {
    it('switches only the reviewed queue and preserves the held seat', () => {
        const prior = { queue: a, seat: c };
        expect(changeStandbyCommitment({ previous: prior, target: b, place: 'queue', reviewed: {} })).toBeNull();
        expect(changeStandbyCommitment({ previous: prior, target: b, place: 'queue', reviewed: { previousStandbyRoom: a } })).toEqual({ queue: b, seat: c });
    });
    it('exchanges an offer for a seat only if the prior seat still matches', () => {
        const prior = { queue: a, seat: b };
        expect(changeStandbyCommitment({ previous: prior, target: a, place: 'seat', reviewed: { previousSeatRoom: c } })).toBeNull();
        expect(changeStandbyCommitment({ previous: prior, target: a, place: 'seat', reviewed: { previousSeatRoom: b } })).toEqual({ queue: null, seat: a });
        expect(changeStandbyCommitment({ previous: empty, target: a, place: 'queue', reviewed: {} })).toEqual({ queue: a, seat: null });
    });
    it('clearing an expired place cannot release a commitment belonging to another room', () => {
        expect(changeStandbyCommitment({ previous: { queue: a, seat: b }, target: a, place: null, reviewed: {} })).toEqual({ queue: null, seat: b });
        expect(changeStandbyCommitment({ previous: { queue: b, seat: a }, target: a, place: null, reviewed: {} })).toEqual({ queue: b, seat: null });
    });
});
