import { describe, expect, it } from 'vitest';
import { changeStandbyCommitment } from '@shared-server/rallar-system/group-state/schedule/standby-commitments.ts';

const a = { applicationId: 'app', workspaceId: 'club', groupId: 'A' };
const b = { ...a, groupId: 'B' };
const c = { ...a, groupId: 'C' };
const empty = { queue: null, seat: null };

describe('one standby queue and one live seat per player in a workspace', () => {
    it('switches only the reviewed queue and preserves the held seat', () => {
        const prior = { queue: a, seat: c };
        expect(changeStandbyCommitment(prior, b, 'queue', {})).toBeNull();
        expect(changeStandbyCommitment(prior, b, 'queue', { previousStandbyRoom: a })).toEqual({ queue: b, seat: c });
    });
    it('exchanges an offer for a seat only if the prior seat still matches', () => {
        const prior = { queue: a, seat: b };
        expect(changeStandbyCommitment(prior, a, 'seat', { previousSeatRoom: c })).toBeNull();
        expect(changeStandbyCommitment(prior, a, 'seat', { previousSeatRoom: b })).toEqual({ queue: null, seat: a });
        expect(changeStandbyCommitment(empty, a, 'queue', {})).toEqual({ queue: a, seat: null });
    });
    it('clearing an expired place cannot release a commitment belonging to another room', () => {
        expect(changeStandbyCommitment({ queue: a, seat: b }, a, null, {})).toEqual({ queue: null, seat: b });
        expect(changeStandbyCommitment({ queue: b, seat: a }, a, null, {})).toEqual({ queue: b, seat: null });
    });
});
