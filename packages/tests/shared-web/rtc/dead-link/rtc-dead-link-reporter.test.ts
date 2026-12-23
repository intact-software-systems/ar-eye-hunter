import { describe, expect, it } from 'vitest';

import {
    DEAD_LINK_REPORT_TTL_MS,
    LANE_CLOSED_LIMIT_MS,
    LANE_OPENING_LIMIT_MS
} from '@shared-web/browser/rtc/dead-link/compute-dead-link-watch.ts';
import { RTC_DEAD_LINK_REPORT_DURATION_MS } from '@shared/rtc/rtc-dead-link-report-request.ts';

import { DeadLinkReporterFixture, NEIGHBOUR, OTHER, SELF } from './dead-link-reporter-fixture.ts';

/** From a report to the next one of the same player: the first has ended, however late it arrived. */
const REPORT_INTERVAL_MS = RTC_DEAD_LINK_REPORT_DURATION_MS + DEAD_LINK_REPORT_TTL_MS;

async function startWithOpenLane(): Promise<DeadLinkReporterFixture> {
    const page = await DeadLinkReporterFixture.start([NEIGHBOUR]);
    await page.openLane(NEIGHBOUR);
    return page;
}

describe('a link that died', () => {
    it('is reported once its lane stayed closed for the limit', async () => {
        const page = await startWithOpenLane();

        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reports()).toEqual([{
            groupRef: page.roomRef,
            reporterSessionId: SELF,
            reportedSessionId: NEIGHBOUR,
            reportId: expect.any(String)
        }]);
        const [message] = page.messages();
        expect(message!.id.senderId).toBe(SELF);
        expect(message!.constraints?.expiresAtMs).toBe(message!.id.ts + DEAD_LINK_REPORT_TTL_MS);
    });

    it('is reported when its connection was removed before the lane\'s close was heard', async () => {
        const page = await startWithOpenLane();

        await page.loseConnectionBeforeLaneClose(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('is not reported when the lane opens again within the limit', async () => {
        const page = await startWithOpenLane();

        await page.loseConnectionBeforeLaneClose(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS - 1);
        await page.openLane(NEIGHBOUR);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('is reported for the neighbour that is gone and for no other', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR, OTHER]);
        await page.openLane(NEIGHBOUR);
        await page.openLane(OTHER);

        await page.closeLane(OTHER);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        expect(page.reportedPeerIds()).toEqual([OTHER]);
    });
});

describe('a lane that never opens', () => {
    it('is reported once the layout has named the neighbour for the limit', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR]);

        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('is not reported when it opens within the limit', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR]);

        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        await page.openLane(NEIGHBOUR);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('keeps its limit when a new layout names the neighbour again', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR]);

        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        await page.adoptLayout([NEIGHBOUR, OTHER]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });
});

describe('a link that stays dead', () => {
    it('is reported again under a new id only after the last report has ended', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        await page.advance(REPORT_INTERVAL_MS - 1);
        expect(page.reports()).toHaveLength(1);
        await page.advance(1);

        const [first, second] = page.reports();
        expect(second!.reportedSessionId).toBe(NEIGHBOUR);
        expect(second!.reportId).not.toBe(first!.reportId);
    });

    it('is not reported sooner because the layout dropped the neighbour meanwhile and names it again', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        await page.adoptLayout([OTHER]);
        await page.openLane(OTHER);
        await page.adoptLayout([OTHER, NEIGHBOUR]);
        await page.advance(REPORT_INTERVAL_MS - 1);
        expect(page.reports()).toHaveLength(1);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR, NEIGHBOUR]);
    });

    it('is reported as soon as the page can tell the server\'s time again', async () => {
        let serverTimeKnown = false;
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR], {
            creationNowEpochMs: () => {
                if (!serverTimeKnown) {
                    throw new Error('The server clock is unreadable');
                }
                return Date.now();
            }
        });
        await page.advance(LANE_OPENING_LIMIT_MS + 5_000);
        expect(page.reports()).toEqual([]);

        serverTimeKnown = true;
        await page.advance(LANE_CLOSED_LIMIT_MS);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });
});

describe('a lane that is closed for a good reason', () => {
    it('is not reported when the layout no longer names the neighbour', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR, OTHER]);
        await page.openLane(NEIGHBOUR);
        await page.openLane(OTHER);

        await page.closeLane(NEIGHBOUR);
        await page.adoptLayout([OTHER]);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('is not reported when the neighbour is no longer in the room', async () => {
        const page = await startWithOpenLane();

        await page.closeLane(NEIGHBOUR);
        await page.acceptRoom([SELF, OTHER]);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('is not reported when this page closed it, unless it then does not open within the opening limit', async () => {
        const page = await startWithOpenLane();

        page.connections.disconnectPeer(NEIGHBOUR);
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('is not reported by a page that is not in the room any more', async () => {
        const page = await startWithOpenLane();

        await page.closeLane(NEIGHBOUR);
        await page.manager.delete(page.roomRef);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
        expect(page.pendingReporterTimerCount()).toBe(0);
    });
});

describe('a page that loses its own server connection', () => {
    it('does not report the lanes that its neighbours closed meanwhile when they open again', async () => {
        const page = await startWithOpenLane();

        page.dropServerConnection();
        await page.loseConnectionBeforeLaneClose(NEIGHBOUR);
        await page.advance(3_000);
        expect(page.pendingReporterTimerCount()).toBe(0);
        await page.connect();
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.openLane(NEIGHBOUR);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('reports a link that is still dead the opening limit after its return', async () => {
        const page = await startWithOpenLane();

        page.dropServerConnection();
        await page.loseConnectionBeforeLaneClose(NEIGHBOUR);
        await page.advance(3_000);
        await page.connect();
        await page.advance(LANE_OPENING_LIMIT_MS);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('sends its last report again with the same id, as it may not have arrived', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        page.dropServerConnection();
        await page.connect();
        await page.advance(LANE_OPENING_LIMIT_MS);
        const [first, copy] = page.reports();
        expect(copy).toEqual(first);

        await page.advance(REPORT_INTERVAL_MS - 1);
        expect(page.reports()).toHaveLength(2);
        await page.advance(1);
        expect(page.reports()[2]!.reportId).not.toBe(first!.reportId);
    });
});

describe('a page or room that never reports', () => {
    it('is a guest\'s, whose reports the server refuses', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR], {
            guestRoom: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' }
        });

        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('is a room without rtc', async () => {
        const page = await DeadLinkReporterFixture.start([]);
        await page.acceptRoom([SELF, NEIGHBOUR, OTHER], { memberPolicy: { maxConcurrentEdgeSetups: 4, transports: 'ws-only' } });
        await page.adoptLayout([NEIGHBOUR]);

        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('is a room in a stage that does not dial its accepted layout', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR]);
        await page.acceptRoom([SELF, NEIGHBOUR, OTHER], { lifecycleState: 'dormant' });

        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('is a page that ends, which keeps no timer', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        expect(page.pendingReporterTimerCount()).toBe(1);

        page.end();
        expect(page.pendingReporterTimerCount()).toBe(0);
        page.connections.disconnectPeer(NEIGHBOUR);
        page.dropServerConnection();
        await page.connect();
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });
});
