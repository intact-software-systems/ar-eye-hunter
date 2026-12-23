import { describe, expect, it } from 'vitest';

import {
    computeRtcDeadLinkReportWrite,
    decodeStoredRtcDeadLinkReport,
    toRtcDeadLinkReportPlacesKeyPrefix
} from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import { RtcTopologyRepositoryInvariantCorruptionError } from '@shared-server/rallar-system/topology/persistence/rtc-topology-errors.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const REPORT = {
    place: 2,
    reporterPrincipalId: 'alice:one',
    reporterSessionId: 'alice-session',
    reportedSessionId: 'bob-session',
    layoutVersion: 7,
    acceptedAtEpochMs: 1_000,
    endsAtEpochMs: 151_000
};

describe('a stored dead-link report', () => {
    it('is read back as it was written and expires when the report ends', () => {
        const write = computeRtcDeadLinkReportWrite(ROOM, REPORT);

        expect(decodeStoredRtcDeadLinkReport(write)).toEqual(REPORT);
        expect(write).toMatchObject({ operation: 'insert', expireAtTimestamp: 151_000 });
    });

    it('is not among the places of a user whose name only starts the same', () => {
        const { key } = computeRtcDeadLinkReportWrite(ROOM, REPORT);

        expect(key.startsWith(toRtcDeadLinkReportPlacesKeyPrefix(ROOM, 'alice:one'))).toBe(true);
        expect(key.startsWith(toRtcDeadLinkReportPlacesKeyPrefix(ROOM, 'alice'))).toBe(false);
    });

    it.each([
        ['an unknown field', { extra: true }],
        ['no end', { endsAtEpochMs: undefined }],
        ['a layout version that is no version', { layoutVersion: 0 }]
    ])('is reported as corrupt with %s', (_name, change) => {
        const { key, value } = computeRtcDeadLinkReportWrite(ROOM, REPORT);

        expect(() => decodeStoredRtcDeadLinkReport({ key, value: JSON.stringify({ ...JSON.parse(value), ...change }) }))
            .toThrow(RtcTopologyRepositoryInvariantCorruptionError);
    });
});
