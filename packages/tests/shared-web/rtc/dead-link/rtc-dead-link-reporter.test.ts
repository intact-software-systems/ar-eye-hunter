import { describe, expect, it } from 'vitest';

import { DeadLinkReporterFixture, NEIGHBOUR, OTHER, SELF } from './dead-link-reporter-fixture.ts';

const LANE_CLOSED_LIMIT_MS = 1_500;
const LANE_OPENING_LIMIT_MS = 10_000;
/** The page that accepted a channel ends it when it still reads `connecting` after this time. */
const FALLEN_BACK_LANE_SETTLE_MS = 1_000;
const REPLACED_LANE_LIMIT_MS = 5_000;
const LAYOUT_GAP_LIMIT_MS = 5_000;
/** The latest a report can reach the server. */
const REPORT_LIFETIME_MS = 15_000;
/** From a report to the next one of the same player: its 150 s have ended, however late it arrived. */
const REPORT_INTERVAL_MS = 165_000;
const SEND_RETRY_MS = 1_000;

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
        expect(message!.route).toMatchObject({ topicId: 'rtc-dead-link', contextId: '["app-1","workspace-1","room"]' });
        expect(message!.id.senderId).toBe(SELF);
        expect(message!.constraints?.expiresAtMs).toBe(message!.id.ts + REPORT_LIFETIME_MS);
    });

    it('is reported although this page replaces the connection that its neighbour closed', async () => {
        const page = await startWithOpenLane();

        await page.closeByNeighbour(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('is timed by a clock that a change of the device\'s time does not move', async () => {
        const page = await startWithOpenLane();

        await page.closeLane(NEIGHBOUR);
        await page.advance(10);
        page.changeDeviceClock(60_000);
        await page.acceptRoom([SELF, NEIGHBOUR, OTHER]);
        expect(page.reports()).toEqual([]);
        page.changeDeviceClock(-120_000);
        await page.advance(LANE_CLOSED_LIMIT_MS - 10);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('is not reported when the lane opens again within the limit', async () => {
        const page = await startWithOpenLane();

        await page.closeByNeighbour(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS - 1);
        await page.openLane(NEIGHBOUR);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('has its full time from the close when the browser let its channel fall back before, unheard', async () => {
        const page = await startWithOpenLane();

        await page.letLaneFallBack(NEIGHBOUR);
        await page.advance(FALLEN_BACK_LANE_SETTLE_MS);
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('is not reported when the channel that fell back is open again, unheard', async () => {
        const page = await startWithOpenLane();

        await page.letLaneFallBack(NEIGHBOUR);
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

    it('is reported in each room whose layout names the neighbour', async () => {
        const page = await startWithOpenLane();
        await page.joinRoom('second-room', [NEIGHBOUR]);

        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        expect(page.reports().map(({ groupRef, reportedSessionId }) => [groupRef, reportedSessionId])).toEqual([
            [page.roomRefOf('room'), NEIGHBOUR],
            [page.roomRefOf('second-room'), NEIGHBOUR]
        ]);
    });

    it.each(['active', 'reconfiguring', 'reconnecting'] as const)(
        'is reported in a room that is %s, which holds its accepted layout\'s links',
        async (lifecycleState) => {
            const page = await startWithOpenLane();
            await page.acceptRoom([SELF, NEIGHBOUR, OTHER], { lifecycleState });

            await page.closeLane(NEIGHBOUR);
            await page.advance(LANE_CLOSED_LIMIT_MS);

            expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
        }
    );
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

describe('a page that holds an earlier layout, because the one its room names has not arrived', () => {
    it('does not report a neighbour that closed its lane, as that one has the newer layout already', async () => {
        const page = await startWithOpenLane();

        await page.nameNewerLayout();
        await page.closeByNeighbour(NEIGHBOUR);
        await page.advance(LANE_OPENING_LIMIT_MS + LANE_CLOSED_LIMIT_MS);

        expect(page.reports()).toEqual([]);
    });
});

describe('a page that holds no layout for a moment', () => {
    it('reports a lane that closed before, its time without a layout left out', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS - 100);

        await page.loseLayout();
        await page.advance(200);
        expect(page.reports()).toEqual([]);
        await page.adoptLayout([NEIGHBOUR, OTHER]);
        await page.advance(99);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('reports a lane that closed meanwhile once its limit has passed with the new layout', async () => {
        const page = await startWithOpenLane();

        await page.loseLayout();
        await page.closeLane(NEIGHBOUR);
        await page.advance(200);
        await page.adoptLayout([NEIGHBOUR]);
        await page.advance(LANE_CLOSED_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('gives a lane that opened again meanwhile and then closed its full limit', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS - 100);

        await page.loseLayout();
        await page.openLane(NEIGHBOUR);
        await page.closeLane(NEIGHBOUR);
        await page.adoptLayout([NEIGHBOUR]);
        await page.advance(LANE_CLOSED_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('reports a neighbour whose open connection it removed meanwhile once that limit has passed with the new layout', async () => {
        const page = await startWithOpenLane();

        await page.loseLayout();
        await page.advance(200);
        page.connections.disconnectPeer(NEIGHBOUR, { resetAttemptBudget: false });
        await page.adoptLayout([NEIGHBOUR]);
        await page.advance(REPLACED_LANE_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('does not report a neighbour that the new layout no longer names', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);

        await page.loseLayout();
        await page.adoptLayout([OTHER]);
        await page.openLane(OTHER);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('gives a neighbour that the next layout dropped the time of a new one when a later layout names it', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.loseLayout();
        await page.adoptLayout([OTHER]);
        await page.openLane(OTHER);

        await page.adoptLayout([OTHER, NEIGHBOUR]);
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('forgets every link of a room that it left', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.loseLayout();

        await page.leaveRoom();
        await page.acceptRoom([SELF, NEIGHBOUR, OTHER]);
        await page.adoptLayout([NEIGHBOUR]);
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('gives every neighbour the time of a new one when it held no layout for longer than a moment', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);

        await page.loseLayout();
        await page.advance(LAYOUT_GAP_LIMIT_MS + 1);
        await page.adoptLayout([NEIGHBOUR]);
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });
});

describe('a neighbour that this page has not dialled yet', () => {
    it('is not reported while the page has no connection slot for it, and has its time from its dial', async () => {
        const page = await DeadLinkReporterFixture.start([]);
        const rooms = ['first', 'second', 'third'].map((groupId) => ({
            groupId,
            neighbours: [1, 2, 3, 4].map((index) => `b-${groupId}-${index}`)
        }));
        for (const { groupId, neighbours } of rooms) {
            await page.joinRoom(groupId, neighbours);
            for (const peerId of page.connections.inFlightPeerIds()) {
                await page.openLane(peerId);
            }
        }
        const [, , third] = rooms;
        const waiting = third!.neighbours.slice(2);
        expect(page.connections.knownPeerIds()).toHaveLength(10);

        await page.advance(REPORT_INTERVAL_MS);
        expect(page.reports()).toEqual([]);
        await page.adoptLayout(waiting, { groupId: 'third' });
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual(waiting);
    });

    it('is not reported while the page waits for the setup of another one, which is', async () => {
        const page = await DeadLinkReporterFixture.start([]);
        await page.acceptRoom([SELF, NEIGHBOUR, OTHER], {
            memberPolicy: { maxConcurrentEdgeSetups: 1, transports: 'rtc-and-ws' }
        });
        await page.adoptLayout([NEIGHBOUR, OTHER]);

        await page.advance(LANE_OPENING_LIMIT_MS + 2_000);
        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
        await page.adoptLayout([OTHER]);
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR, OTHER]);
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

    it('has its full time when it opened again and died just before its last report ended', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);
        await page.openLane(NEIGHBOUR);

        await page.advance(REPORT_INTERVAL_MS - 1);
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS - 1);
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
        await page.advance(SEND_RETRY_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('is not taken for reported when the server connection was already closing', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        page.startServerConnectionClose();
        await page.advance(LANE_CLOSED_LIMIT_MS + REPORT_LIFETIME_MS);

        page.dropServerConnection();
        await page.connect();
        await page.advance(LANE_OPENING_LIMIT_MS);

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

    it.each([
        ['disconnected its neighbour', (page: DeadLinkReporterFixture) => page.connections.disconnectPeer(NEIGHBOUR)],
        ['removed the connection', (page: DeadLinkReporterFixture) => page.connections.removePeerIfPresent(NEIGHBOUR)],
        ['replaced a connection that was only disturbed', async (page: DeadLinkReporterFixture) => {
            await page.disturbConnection(NEIGHBOUR);
            await page.acceptRoom([SELF, NEIGHBOUR, OTHER, 'd-joiner']);
        }]
    ])('is reported only when this page %s and it then stays down for 5 s', async (_name, closeOwn) => {
        const page = await startWithOpenLane();
        const closed = page.connections.readPeer(NEIGHBOUR);

        await closeOwn(page);
        await page.advance(REPLACED_LANE_LIMIT_MS - 1);
        expect(page.connections.readPeer(NEIGHBOUR)).not.toBe(closed);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('is not reported after a disturbance of 4 s during which another player joined', async () => {
        const page = await startWithOpenLane();

        await page.disturbConnection(NEIGHBOUR);
        await page.acceptRoom([SELF, NEIGHBOUR, OTHER, 'd-joiner']);
        await page.advance(4_000);
        await page.openLane(NEIGHBOUR);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('gives no more time to a lane that never opened, or to another neighbour', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR, OTHER]);
        await page.openLane(OTHER);
        await page.advance(LANE_OPENING_LIMIT_MS - LANE_CLOSED_LIMIT_MS);
        await page.closeLane(OTHER);

        page.connections.disconnectPeer(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR, OTHER]);
    });

    it('gives no more time to another neighbour whose lane closes at the same moment', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR, OTHER]);
        await page.openLane(NEIGHBOUR);
        await page.openLane(OTHER);

        const otherCloses = page.closeLane(OTHER);
        page.connections.disconnectPeer(NEIGHBOUR);
        await otherCloses;
        await page.advance(LANE_CLOSED_LIMIT_MS);

        expect(page.reportedPeerIds()).toEqual([OTHER]);
    });

    it('is not reported by a page that is not in the room any more', async () => {
        const page = await startWithOpenLane();

        await page.closeLane(NEIGHBOUR);
        await page.manager.delete(page.roomRef);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
        expect(page.pendingReporterTimerCount()).toBe(0);
    });

    it('is not reported by a page whose own stay in the room has ended', async () => {
        const page = await startWithOpenLane();

        await page.closeLane(NEIGHBOUR);
        await page.acceptRoom([NEIGHBOUR, OTHER]);
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });
});

describe('a page that loses its own server connection', () => {
    it('does not report the lanes that its neighbours closed meanwhile when they open again', async () => {
        const page = await startWithOpenLane();

        page.dropServerConnection();
        await page.closeByNeighbour(NEIGHBOUR);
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

        await page.closeByNeighbour(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS - 1);
        page.dropServerConnection();
        await page.advance(3_000);
        await page.connect();
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('gives every link its full time when the server had stopped answering before the loss', async () => {
        const page = await startWithOpenLane();
        page.server.stopAnswering();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS + 1_000);
        expect(page.reports()).toEqual([]);

        page.dropServerConnection();
        await page.server.answerAgain();
        await page.advance(3_000);
        await page.connect();
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('reports a link that is still dead under a new id, as its new stay in the room ended its report', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        page.dropServerConnection();
        await page.connect();
        await page.advance(200);
        await page.startNewStay(SELF);
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toHaveLength(1);
        await page.advance(1);

        const [first, second] = page.reports();
        expect(second).toEqual({ ...first, reportId: expect.any(String) });
        expect(second!.reportId).not.toBe(first!.reportId);
    });

    it('takes no second report place while its stay in the room is the same', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        page.dropServerConnection();
        await page.connect();
        await page.advance(REPORT_INTERVAL_MS - 1);
        expect(page.reports()).toHaveLength(1);
        await page.advance(1);

        expect(page.reports()).toHaveLength(2);
    });
});

describe('a page whose own network is gone while its server connection still looks open', () => {
    it('does not report its neighbours, whose lanes all closed, and gives them the opening limit when it is back', async () => {
        const page = await DeadLinkReporterFixture.start([NEIGHBOUR, OTHER]);
        await page.openLane(NEIGHBOUR);
        await page.openLane(OTHER);

        page.server.stopAnswering();
        await page.closeLane(NEIGHBOUR);
        await page.closeLane(OTHER);
        await page.advance(20_000);
        expect(page.reports()).toEqual([]);
        await page.server.answerAgain();
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toEqual([]);
        await page.openLane(NEIGHBOUR);
        await page.advance(1);

        expect(page.reportedPeerIds()).toEqual([OTHER]);
    });

    it('reports a dead link when the server only answers slowly', async () => {
        const page = await startWithOpenLane();

        page.server.stopAnswering();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS + 2_000);
        expect(page.reports()).toEqual([]);
        await page.server.answerAgain();

        expect(page.reportedPeerIds()).toEqual([NEIGHBOUR]);
    });

    it('does not report a neighbour whose lane opened before the server answered', async () => {
        const page = await startWithOpenLane();

        page.server.stopAnswering();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS + 100);
        await page.openLane(NEIGHBOUR);
        await page.server.answerAgain();

        expect(page.reports()).toEqual([]);
    });
});

describe('a neighbour that came back into the room', () => {
    it('is reported again after the opening limit when its link is still dead, as its new stay ended the report', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        await page.advance(LANE_CLOSED_LIMIT_MS);

        await page.startNewStay(NEIGHBOUR);
        await page.advance(LANE_OPENING_LIMIT_MS - 1);
        expect(page.reports()).toHaveLength(1);
        await page.advance(1);

        const [first, second] = page.reports();
        expect(second).toEqual({ ...first, reportId: expect.any(String) });
        expect(second!.reportId).not.toBe(first!.reportId);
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

    it('is a room of another workspace, for the neighbour that this page does not dial', async () => {
        const page = await startWithOpenLane();
        await page.acceptRoom([SELF, NEIGHBOUR, OTHER], { workspaceId: 'workspace-2' }, 'other-room');
        await page.adoptLayout([OTHER], { groupId: 'other-room' });

        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it.each(['dormant', 'connecting'] as const)(
        'is a room that is %s, which does not dial its accepted layout',
        async (lifecycleState) => {
            const page = await DeadLinkReporterFixture.start([NEIGHBOUR]);
            await page.acceptRoom([SELF, NEIGHBOUR, OTHER], { lifecycleState });

            await page.advance(REPORT_INTERVAL_MS);

            expect(page.reports()).toEqual([]);
        }
    );

    it('is a room with only a layout that the page made for itself', async () => {
        const page = await DeadLinkReporterFixture.start([]);
        await page.adoptLayout([NEIGHBOUR], { overlay: { provenance: 'bootstrap' } });

        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('is a page that ends, which keeps no timer and hears of no connection', async () => {
        const page = await startWithOpenLane();
        await page.closeLane(NEIGHBOUR);
        expect(page.pendingReporterTimerCount()).toBe(1);

        page.end();
        expect(page.pendingReporterTimerCount()).toBe(0);
        expect(page.connections.removeRtcPeerLifecycleById('rtc-dead-link-reporter')).toBe(false);
        page.connections.disconnectPeer(NEIGHBOUR);
        page.dropServerConnection();
        await page.connect();
        await page.advance(REPORT_INTERVAL_MS);

        expect(page.reports()).toEqual([]);
    });

    it('is a page that ends before the server has answered it', async () => {
        const page = await startWithOpenLane();
        page.server.stopAnswering();
        await page.closeLane(NEIGHBOUR);
        await page.advance(20_000);

        page.end();
        await page.server.answerAgain();

        expect(page.pendingReporterTimerCount()).toBe(0);
        expect(page.reports()).toEqual([]);
    });
});
