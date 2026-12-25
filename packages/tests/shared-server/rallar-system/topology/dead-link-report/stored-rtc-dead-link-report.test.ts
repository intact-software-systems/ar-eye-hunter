import { describe, expect, it } from 'vitest';

import {
    computeRtcDeadLinkReportWrite,
    decodeStoredRtcDeadLinkReport,
    toRtcDeadLinkReportsKeyPrefix
} from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import { RtcTopologyRepositoryInvariantCorruptionError } from '@shared-server/rallar-system/topology/persistence/rtc-topology-errors.ts';

import { toReportId } from './rtc-dead-link-report-test-fixtures.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const REPORT = {
    place: 2,
    reporterPrincipalId: 'alice:one',
    reporterSessionId: 'alice-session',
    reportedSessionId: 'bob-session',
    reportId: toReportId(7),
    acceptedAtEpochMs: 1_000,
    endsAtEpochMs: 151_000,
    reporterPresence: { generationId: 'alice-generation', generationVersion: 900 },
    reportedPresence: { generationId: 'bob-generation', generationVersion: 800 },
    replaced: { reportedSessionId: 'carol-session', endsAtEpochMs: 900 }
};

describe('a stored dead-link report', () => {
    it('is read back as it was written and stays for ten minutes after the report ends', () => {
        const write = computeRtcDeadLinkReportWrite(ROOM, REPORT, null);

        expect(decodeStoredRtcDeadLinkReport({ ...write, revision: 3 })).toEqual({ ...REPORT, revision: 3 });
        expect(write).toMatchObject({ operation: 'insert', expireAtTimestamp: 751_000 });
    });

    it('takes the place of an ended report only at the revision that was read', () => {
        expect(computeRtcDeadLinkReportWrite(ROOM, REPORT, 4)).toMatchObject({ operation: 'update', expectedRevision: 4 });
    });

    it('is not among the reports of a room whose name only starts the same', () => {
        const { key } = computeRtcDeadLinkReportWrite({ ...ROOM, groupId: 'room:two' }, REPORT, null);

        expect(key.startsWith(toRtcDeadLinkReportsKeyPrefix({ ...ROOM, groupId: 'room:two' }))).toBe(true);
        expect(key.startsWith(toRtcDeadLinkReportsKeyPrefix(ROOM))).toBe(false);
    });

    it.each([
        ['an unknown field', { extra: true }],
        ['no end', { endsAtEpochMs: undefined }],
        ['a player whose stay is not named', { reportedPresence: { generationId: 'bob-generation' } }],
        ['a replaced report without its end', { replaced: { reportedSessionId: 'carol-session' } }],
        ['an id that no page draws', { reportId: 'too-short' }]
    ])('is reported as corrupt with %s', (_name, change) => {
        const { key, value } = computeRtcDeadLinkReportWrite(ROOM, REPORT, null);

        expect(() => decodeStoredRtcDeadLinkReport({ key, value: JSON.stringify({ ...JSON.parse(value), ...change }), revision: 0 }))
            .toThrow(RtcTopologyRepositoryInvariantCorruptionError);
    });
});
