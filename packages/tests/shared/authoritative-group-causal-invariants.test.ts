import {
    describe,
    expect,
    it
} from 'vitest';

import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import { validateGroupStateDeltaEnvelope } from '@shared/api/group-state-delta.ts';

import { createDeltaEnvelopeFixture } from '../shared-server/rallar-system/group-state/presence/group-state-delta-envelope-fixtures.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

describe('authoritative group causal invariants', () => {
    it.each(
        [
            ['snapshotVersion', /snapshotVersion.*causalRevision\.groupRevision/u],
            ['presenceVersion', /presenceVersion.*causalRevision\.presenceRevision/u]
        ] as const
    )('identifies a mismatched group %s and its causal revision', (field, diagnostic) => {
        const snapshot = createGroupSnapshotFixture({
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId: 'group-1',
            sessionIds: []
        });

        expect(() => validateAuthoritativeGroupSnapshot(snapshot)).not.toThrow();
        expect(() =>
            validateAuthoritativeGroupSnapshot({
                ...snapshot,
                group: { ...snapshot.group, [field]: snapshot.group[field] + 1 }
            })
        ).toThrow(diagnostic);
    });

    it.each(
        [
            ['snapshotVersion', /snapshotVersion.*resultingCausalRevision\.groupRevision/u],
            ['presenceVersion', /presenceVersion.*resultingCausalRevision\.presenceRevision/u]
        ] as const
    )('checks delta %s against the result even when the event has an earlier revision', (field, diagnostic) => {
        const fixture = createDeltaEnvelopeFixture({ audienceSessionIds: ['alice-session'] });
        const envelope = {
            ...fixture,
            resultingCausalRevision: { groupRevision: 5, presenceRevision: 5 },
            group: { ...fixture.group, snapshotVersion: 5, presenceVersion: 5 }
        };

        expect(envelope.event.causalRevision).toEqual({ groupRevision: 2, presenceRevision: 2 });
        expect(() => validateGroupStateDeltaEnvelope(envelope)).not.toThrow();
        expect(() =>
            validateGroupStateDeltaEnvelope({
                ...envelope,
                group: { ...envelope.group, [field]: 2 }
            })
        ).toThrow(diagnostic);
    });
});
