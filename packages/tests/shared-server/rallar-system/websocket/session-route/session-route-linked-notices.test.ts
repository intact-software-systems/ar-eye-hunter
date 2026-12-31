import { describe, expect, it } from 'vitest';

import type { ReplicaLinkReceivedNotice } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import { createReplicaLinkSessionRouteNoticeTransport } from '@shared-server/rallar-system/websocket/session-route/create-replica-link-session-route-notice-transport.ts';
import type { SessionRouteWireNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';

import { LinkedTestCluster } from './session-route-linked-test-cluster.ts';
import { CHANNEL, SESSION, settle } from './session-route-test-cluster.ts';

const REPLACED = { code: 1000, reason: 'connection-replaced' };
const PEER = 'peer';
const CLAIM: SessionRouteWireNotice = {
    kind: 'session-route-claim',
    version: 1,
    channel: CHANNEL,
    sessionId: SESSION,
    generationVersion: 2,
    isOpen: true,
    awaitedHolderIds: ['own']
};
const RELEASE: SessionRouteWireNotice = {
    kind: 'session-route-release',
    version: 1,
    channel: CHANNEL,
    sessionId: SESSION,
    holderId: PEER,
    belowGenerationVersion: 2
};

/** What one process hears of a notice a peer sent over its link. */
async function hearOverLink(notice: object): Promise<readonly SessionRouteWireNotice[]> {
    const heard: SessionRouteWireNotice[] = [];
    const listeners: ((received: ReplicaLinkReceivedNotice) => void)[] = [];
    const transport = createReplicaLinkSessionRouteNoticeTransport({
        sendNotice: () => {},
        onNoticeDo: (listener) => {
            listeners.push(listener);
        }
    });
    await transport.subscribe(CHANNEL, (received) => heard.push(received));
    listeners.forEach((listener) => listener({ peerStreamId: PEER, notice: JSON.parse(JSON.stringify(notice)) }));
    return heard;
}

describe('a session route notice from a link', () => {
    it.each([CLAIM, RELEASE])('is taken when its sender may send it: $kind', async (notice) => {
        expect(await hearOverLink(notice)).toEqual([notice]);
    });

    it.each([
        ['a release for another process than its sender', { ...RELEASE, holderId: 'third' }],
        ['a claim that awaits its own sender', { ...CLAIM, awaitedHolderIds: ['own', PEER] }],
        ['a notice of another channel', { ...CLAIM, channel: 'other' }],
        ['a notice of another version', { ...CLAIM, version: 2 }],
        ['a notice that says more than its kind does', { ...CLAIM, holderId: PEER }],
        ['a claim without its connection\'s version', { ...CLAIM, generationVersion: undefined }],
        ['a notice past the bound of a NOTIFY', { ...CLAIM, sessionId: 'x'.repeat(8_000) }]
    ])('is not taken when it is %s', async (_name, notice) => {
        expect(await hearOverLink(notice)).toEqual([]);
    });
});

/** Two sessions that moved from `a` to `b`; no claim has arrived yet. */
async function createTwoMovedSessions(fail: (cluster: LinkedTestCluster) => void) {
    const cluster = new LinkedTestCluster();
    const [a, b] = [cluster.add('a'), cluster.add('b')];
    for (const sessionId of ['one', 'two']) {
        await a.connect(1, sessionId);
    }
    const connected = [];
    for (const sessionId of ['one', 'two']) {
        connected.push(await b.register(2, sessionId));
    }
    fail(cluster);
    connected.forEach((connect) => connect.status === 'registered' && connect.claim && b.handover.publishClaim(connect.claim));
    await settle();
    return { cluster, a, b };
}

/** When each claim for the session left over the links, from the first on. */
function readClaimTimes(cluster: LinkedTestCluster, sessionId: string): readonly number[] {
    return cluster.sentOverLinks.filter(({ notice }) => 'sessionId' in notice && notice.sessionId === sessionId).map(({ atMs }) => atMs - 1_000);
}

describe('SessionRouteHandover over the links and by NOTIFY', () => {
    it('moves a session over the links alone, and the NOTIFY copies change nothing after that', async () => {
        const cluster = new LinkedTestCluster();
        const [a, b] = [cluster.add('a'), cluster.add('b')];
        const older = await a.connect(1);
        const newer = await b.connect(2);

        await cluster.deliverLinks();
        expect(older?.closedWith).toEqual(REPLACED);
        expect(b.route(2)).toBe('here');
        await cluster.deliverAll();
        await cluster.deliverLinks();

        expect(newer?.closedWith).toBeUndefined();
        expect([a.route(1), b.route(2)]).toEqual(['elsewhere', 'here']);
    });

    it('moves a session by NOTIFY alone, and the link copies change nothing after that', async () => {
        const cluster = new LinkedTestCluster();
        const [a, b] = [cluster.add('a'), cluster.add('b')];
        const older = await a.connect(1);
        const newer = await b.connect(2);

        await cluster.deliverAll();
        expect(older?.closedWith).toEqual(REPLACED);
        expect(b.route(2)).toBe('here');
        await cluster.deliverLinks();

        expect(newer?.closedWith).toBeUndefined();
        expect([a.route(1), b.route(2)]).toEqual(['elsewhere', 'here']);
    });

    it('repeats each claim over the links on time while the database answers nothing', async () => {
        const { cluster, b } = await createTwoMovedSessions((silenced) => {
            silenced.isSilent = true;
        });

        for (let second = 0; second < 7; second += 1) {
            // Not awaited: the run that waits for the database never ends.
            void cluster.timers.advance(1_000);
            await settle();
        }

        expect(readClaimTimes(cluster, 'one')).toEqual([0, 1_000, 3_000, 7_000]);
        expect(readClaimTimes(cluster, 'two')).toEqual([0, 1_000, 3_000, 7_000]);
        await cluster.deliverLinks();
        expect(b.view.getUnansweredClaims()).toEqual([]);
    });

    it('repeats every claim both ways while each NOTIFY is refused, and reports the outage once, with its end', async () => {
        const { cluster, b } = await createTwoMovedSessions((refusing) => {
            refusing.publishFailure = new Error('refused');
        });

        await cluster.timers.advance(3_000);

        expect(readClaimTimes(cluster, 'one')).toEqual([0, 1_000, 3_000]);
        expect(readClaimTimes(cluster, 'two')).toEqual([0, 1_000, 3_000]);
        expect(b.failures.map(({ message, cause }) => ({ message, cause })))
            .toEqual([{ message: 'session-route-claim notice was not published', cause: cluster.publishFailure }]);
        expect(b.failedCounts).toEqual([]);

        cluster.publishFailure = undefined;
        await cluster.timers.advance(4_000);

        expect(cluster.published.map(({ atMs, notice }) => [notice.sessionId, atMs - 1_000])).toEqual([['one', 7_000], ['two', 7_000]]);
        expect(b.failedCounts).toEqual([6]);
        expect(b.failures).toHaveLength(1);
    });

    it.each(['claim', 'release'] as const)('moves a session whose %s was lost over the links and as a NOTIFY within the next repeat', async (lost) => {
        const cluster = new LinkedTestCluster();
        const [a, b] = [cluster.add('a'), cluster.add('b')];
        const older = await a.connect(1);
        await b.connect(2);
        await settle();
        if (lost === 'release') {
            cluster.deliverLinked(cluster.overLinks.shift()!);
            await settle();
        }
        cluster.overLinks.length = 0;
        cluster.notices.length = 0;
        expect(b.route(2)).toBe('awaiting-holders');

        await cluster.timers.advance(1_000);
        await cluster.deliverLinks();

        expect(older?.closedWith).toEqual(REPLACED);
        expect(b.route(2)).toBe('here');
        expect(b.view.getUnansweredClaims()).toEqual([]);
    });

    it('sends nothing more once it is stopped with a claim that nobody answered', async () => {
        const cluster = new LinkedTestCluster();
        const [a, b] = [cluster.add('a'), cluster.add('b')];
        await a.connect(1);
        await b.connect(2);
        await settle();
        const sent = [cluster.sentOverLinks.length, cluster.published.length];

        await b.stop();
        await cluster.timers.advance(60_000);

        expect(sent).toEqual([1, 1]);
        expect(b.view.getUnansweredClaims()).toHaveLength(1);
        expect([cluster.sentOverLinks.length, cluster.published.length]).toEqual(sent);
    });

    it.each(['links', 'NOTIFY'] as const)('answers a claim by %s the way it came and no other', async (way) => {
        const cluster = new LinkedTestCluster();
        const [a, b] = [cluster.add('a'), cluster.add('b')];
        await a.connect(1);
        await b.connect(2);
        await settle();

        await (way === 'links' ? cluster.deliverLinks() : cluster.deliverAll());

        expect(b.route(2)).toBe('here');
        const releases = [cluster.sentOverLinks, cluster.published]
            .map((sent) => sent.filter(({ notice }) => 'kind' in notice && notice.kind === 'session-route-release').length);
        expect(releases).toEqual(way === 'links' ? [1, 0] : [0, 1]);
    });

    it.each(['links', 'NOTIFY'] as const)('changes nothing when a claim comes by %s long after a newer one', async (lateWay) => {
        const cluster = new LinkedTestCluster();
        const [a, b, c] = [cluster.add('a'), cluster.add('b'), cluster.add('c')];
        await a.connect(1);
        await b.connect(2);
        await settle();
        const claim = cluster.notices[0]!;
        const newest = await c.connect(3);
        await cluster.deliverLinks();
        await cluster.deliverAll();
        await cluster.timers.advance(2_000);
        cluster.published.length = 0;
        cluster.overLinks.length = 0;

        if (lateWay === 'links') {
            cluster.deliverLinked({ from: 'b', notice: claim });
        }
        else {
            cluster.deliver(claim);
        }
        await settle();

        expect(newest?.closedWith).toBeUndefined();
        expect([a.route(1), b.route(2), c.route(3)]).toEqual(['elsewhere', 'elsewhere', 'here']);
        expect([cluster.published, cluster.overLinks]).toEqual([[], []]);
    });

    it.each(['links', 'NOTIFY'] as const)('does not end the wait of a new claim by %s with the release of an older one', async (lateWay) => {
        const cluster = new LinkedTestCluster();
        const [a, b] = [cluster.add('a'), cluster.add('b')];
        await a.connect(1);
        await b.connect(2);
        await cluster.deliverLinks();
        await cluster.deliverAll();
        const release = cluster.published.at(-1)!.notice;
        expect(release).toMatchObject({ kind: 'session-route-release', holderId: 'a', belowGenerationVersion: 2 });
        await cluster.timers.advance(2_000);
        await a.connect(3);
        await b.connect(4);
        await settle();
        cluster.overLinks.length = 0;
        cluster.notices.length = 0;

        if (lateWay === 'links') {
            cluster.deliverLinked({ from: 'a', notice: release });
        }
        else {
            cluster.deliver(release);
        }

        expect(b.route(4)).toBe('awaiting-holders');
        await cluster.timers.advance(1_000);
        await cluster.deliverLinks();
        expect(b.route(4)).toBe('here');
    });
});
