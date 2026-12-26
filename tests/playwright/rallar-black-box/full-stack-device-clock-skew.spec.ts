import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

import type { RallarMessage } from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { readFullStackConfig, type FullStackUser } from './full-stack-helpers.ts';

declare global {
    interface Window {
        deviceClockSkewMs: number;
    }
}

interface Delivery {
    readonly marker: string;
    readonly carrier: string;
}

type NoticeStrategy = 'rtc' | 'rtc-with-ws-fallback';

interface NoticeInput {
    readonly marker: string;
    readonly strategy: NoticeStrategy;
    readonly ttlMs: number;
}

interface NoticeOutcome {
    readonly marker: string;
    readonly state: string;
    readonly rtcHops: number | undefined;
    readonly relay: readonly string[];
    readonly farRecipient: readonly string[];
}

interface OpenMemberInput {
    readonly page: Page;
    readonly user: FullStackUser;
    readonly roomRef: GroupRef;
    readonly createsRoom: boolean;
}

type Member = Awaited<ReturnType<typeof openMember>>;

interface RoomPath {
    readonly sender: Member;
    readonly relay: Member;
    readonly farRecipient: Member;
}

const config = readFullStackConfig();
const packagesUrl = '/@fs' + fileURLToPath(new URL('../../../packages/', import.meta.url));
const pageUrl = '/@fs' + fileURLToPath(new URL('../../../examples/room-scoreboard/index.html', import.meta.url));

const MESSAGE_TTL_MS = 5_000;
/** More than the lifetime, so a deadline judged by the skewed clock has passed before the first send. */
const SKEW_MS = 6_000;
/**
 * More than both windows of a replaced room layout: a sender still forwards over it for 7.5 s, half of the 15 s for which
 * a receiver still admits it.
 */
const OVERLAP_SKEW_MS = 20_000;
/** A layout dated this far ahead of the server's time was not in its overlap until the server had caught up. */
const SMALL_OVERLAP_SKEW_MS = 3_000;
const FULL_MESH_TOPOLOGY = { topologyKind: 'mesh', degreeLimit: 5, meshParamK: 2 } as const;
/** A tree of three members with at most two neighbors each is a path: one end's message reaches the other by a relay. */
const PATH_TOPOLOGY = { topologyKind: 'tree', degreeLimit: 2, meshParamK: 1 } as const;

/** Each member's number of RTC neighbors, sorted. */
const MESH_NEIGHBOR_COUNTS = [2, 2, 2];
const PATH_NEIGHBOR_COUNTS = [1, 1, 2];
/** Pages return 18 times, about 3 s each on a slow machine, one after another. */
const TEST_TIMEOUT_MS = 180_000;

test('a device clock that is wrong by more than a message lifetime loses no RTC message at its sender or its relay (D1166)', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    test.setTimeout(TEST_TIMEOUT_MS);
    const second = await browser.newPage({ baseURL });
    const third = await browser.newPage({ baseURL });
    try {
        const roomRef = {
            applicationId: config.applicationId,
            workspaceId: config.workspaceId,
            groupId: crypto.randomUUID()
        };
        const owner = await openMember({ page, user: config.userA, roomRef, createsRoom: true });
        const members = [
            owner,
            await openMember({ page: second, user: config.userB, roomRef, createsRoom: false }),
            await openMember({ page: third, user: config.userC, roomRef, createsRoom: false })
        ];
        // The room must first have settled on its default full mesh, or a half-joined room would pass for the path.
        await waitForNeighborCounts(members, MESH_NEIGHBOR_COUNTS);
        await sendWhileReshaping(members, -OVERLAP_SKEW_MS);
        await owner.evaluate(({ shapeRoom }, topology) => shapeRoom(topology), FULL_MESH_TOPOLOGY);
        await waitForNeighborCounts(members, MESH_NEIGHBOR_COUNTS);
        await sendWhileReshaping(members, SMALL_OVERLAP_SKEW_MS);

        const outcomes: NoticeOutcome[] = [];
        const expected: NoticeOutcome[] = [];
        for (const strategy of ['rtc', 'rtc-with-ws-fallback'] as const) {
            for (const skewMs of [SKEW_MS, -SKEW_MS]) {
                for (const skewed of ['sender', 'relay'] as const) {
                    const marker = `${strategy}, ${skewed} ${skewMs > 0 ? 'fast' : 'slow'}`;
                    const path = await skewSeat(members, skewed, skewMs);
                    const outcome = await sendNotice(path, marker, strategy);
                    outcomes.push({
                        marker,
                        ...outcome,
                        relay: await readCarriers(path.relay, marker),
                        farRecipient: await readCarriers(path.farRecipient, marker)
                    });
                    expected.push({
                        marker,
                        state: 'acknowledged',
                        rtcHops: 1,
                        relay: ['rtc'],
                        farRecipient: ['rtc']
                    });
                }
            }
        }
        expect(outcomes).toEqual(expected);
    }
    finally {
        await Promise.all([second.close(), third.close()]);
    }
});

/**
 * Reshapes the full mesh to a path on skewed clocks, then sets the clocks right. Each end of the path sends from its own
 * page as it adopts the path, well inside the time it still forwards over the mesh.
 */
async function sendWhileReshaping(members: readonly Member[], skewMs: number): Promise<void> {
    await setSkew(members, skewMs, MESH_NEIGHBOR_COUNTS);
    await Promise.all(
        members.map((member) =>
            member.evaluate(({ sendOnceReshaped }, input) => sendOnceReshaped(input), {
                marker: `overlap ${skewMs}`,
                strategy: 'rtc' as const,
                ttlMs: MESSAGE_TTL_MS
            })
        )
    );
    await members[0].evaluate(({ shapeRoom }, topology) => shapeRoom(topology), PATH_TOPOLOGY);
    const path = await readRoomPath(members);
    // Two hops: the path's one neighbor, and the other end over the full mesh the path replaced.
    for (const end of [path.sender, path.farRecipient]) {
        const sent = await end.evaluate(({ readReshapeSend }) => readReshapeSend());
        expect(sent?.outcome, `clocks off by ${skewMs} ms; ${JSON.stringify(sent?.routing)}`)
            .toEqual({ state: 'acknowledged', rtcHops: 2 });
    }
    await setSkew(members, 0, PATH_NEIGHBOR_COUNTS);
    const settled = await readRoomPath(members);
    await expect.poll(
        () => sendNotice(settled, 'control', 'rtc'),
        { timeout: 30_000 }
    ).toEqual({ state: 'acknowledged', rtcHops: 1 });
}

/**
 * Leaves one seat of the path on a skewed clock and the others on the right one. A page that returns can get another
 * seat, so for a fast clock all pages jump ahead before the seats are read; setting a clock back ends nothing.
 * The message sent before the next skew has every page read its clock, so the next jump is noticed.
 */
async function skewSeat(
    members: readonly Member[],
    skewed: 'sender' | 'relay',
    skewMs: number
): Promise<RoomPath> {
    await setSkew(members, Math.max(skewMs, 0), PATH_NEIGHBOR_COUNTS);
    const path = await readRoomPath(members);
    await Promise.all(members.map((member) => setMemberSkew(member, member === path[skewed] ? skewMs : 0)));
    return path;
}

async function sendNotice(path: RoomPath, marker: string, strategy: NoticeStrategy) {
    return await path.sender.evaluate(({ send }, input) => send(input), { marker, strategy, ttlMs: MESSAGE_TTL_MS });
}

/**
 * One page after another, each once the room is whole again: pages that return together on clocks that also moved back
 * can miss each other over RTC, on any build.
 */
async function setSkew(
    members: readonly Member[],
    skewMs: number,
    neighborCounts: readonly number[]
): Promise<void> {
    for (const member of members) {
        await setMemberSkew(member, skewMs);
        await waitForNeighborCounts(members, neighborCounts);
    }
}

/**
 * A clock that jumps ahead cannot be told from a device that slept, so it ends the page's connection once (D1199). The
 * page comes back by itself, on the clock that is wrong from then on.
 */
async function setMemberSkew(member: Member, skewMs: number): Promise<void> {
    await member.evaluate(async ({ waitForReturn }, skew) => {
        const returned = skew > window.deviceClockSkewMs ? waitForReturn() : undefined;
        window.deviceClockSkewMs = skew;
        await returned;
    }, skewMs);
}

async function readCarriers(member: Member, marker: string): Promise<readonly string[]> {
    return await member.evaluate(
        ({ deliveries }, wanted) =>
            deliveries.filter((delivery) => delivery.marker === wanted).map(({ carrier }) => carrier),
        marker
    );
}

/** Waits until every member's planned RTC neighbors are ready and their counts, sorted, are the expected ones. */
async function waitForNeighborCounts(
    members: readonly Member[],
    expected: readonly number[]
): Promise<readonly number[]> {
    let ready: number[] = [];
    await expect.poll(async () => {
        const neighbors = await Promise.all(
            members.map((member) => member.evaluate(({ readNeighborCounts }) => readNeighborCounts()))
        );
        ready = neighbors.map((counts) => counts.ready);
        return { desired: neighbors.map((counts) => counts.desired).toSorted(), ready: ready.toSorted() };
    }, { timeout: 30_000, intervals: [200] }).toEqual({ desired: expected, ready: expected });
    return ready;
}

async function readRoomPath(members: readonly Member[]): Promise<RoomPath> {
    return toRoomPath(members, await waitForNeighborCounts(members, PATH_NEIGHBOR_COUNTS));
}

/** A path's middle member has both others as neighbors; each end has only the middle one. */
function toRoomPath(members: readonly Member[], neighborCounts: readonly number[]): RoomPath {
    const [sender, farRecipient] = members.filter((_member, index) => neighborCounts[index] === 1);
    return { sender, farRecipient, relay: members[neighborCounts.indexOf(2)] };
}

async function openMember({ page, user, roomRef, createsRoom }: OpenMemberInput) {
    // The page loads, signs in, connects and joins on a clock that is already wrong.
    await page.addInitScript((skewMs) => {
        window.deviceClockSkewMs = skewMs;
        const SystemDate = Date;
        const readDeviceEpochMs = () => SystemDate.now() + window.deviceClockSkewMs;
        globalThis.Date = new Proxy(SystemDate, {
            construct: (target, values) =>
                Reflect.construct(target, values.length > 0 ? values : [readDeviceEpochMs()]),
            get: (target, key) => key === 'now' ? readDeviceEpochMs : Reflect.get(target, key)
        });
    }, SKEW_MS);
    await page.goto(pageUrl);
    return await page.evaluateHandle(async ({ packagesUrl, roomRef, createsRoom, apiBaseUrl, username, password }) => {
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(
            packagesUrl + 'shared-web/browser/rallar.ts'
        );
        const { startRejoinAfterSuspension }:
            typeof import('@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts') = await import(
                packagesUrl + 'shared-web/browser/connection/server-clock/rejoin-after-suspension.ts'
            );
        const { readableLayoutTransitionsCache }: typeof import('@shared/repository/overlays-repository.ts') =
            await import(packagesUrl + 'shared/repository/overlays-repository.ts');
        rallar.configure({ apiBaseUrl });
        rallar.setDefaults({ applicationId: roomRef.applicationId, workspaceId: roomRef.workspaceId });
        const { accessToken, clientId } = await rallar.auth.login({ username, password });
        await rallar.connect();
        const deliveries: Delivery[] = [];
        const notices = rallar.messages.room<string>({
            roomRef,
            topicId: 'room.device-clock',
            typeId: 'notice',
            purpose: 'notification',
            access: 'members'
        });
        const receive = (marker: string, message: RallarMessage<string>) => {
            deliveries.push({ marker, carrier: message.transport });
        };
        notices.onRtc(receive);
        notices.onWs(receive);
        if (createsRoom) {
            await rallar.rooms.createAndSwitch({ ...roomRef, displayName: 'Device clocks', joinMode: 'open' });
        }
        else {
            await rallar.rooms.join(roomRef);
        }
        let returned = Promise.withResolvers<void>();
        startRejoinAfterSuspension({
            ws: rallar.ws,
            suspended: () => {},
            // The connection's end left the page's rooms waiting for this connect.
            rejoin: async () => {
                await rallar.connect();
                returned.resolve();
            },
            failed: (error) => returned.reject(error)
        });
        // The lane the notices travel on; a room's default realtime lane can be open while this one is not.
        const lane = rallar.realtime.room({ roomRef, laneId: 'reliable' });
        const readNeighborCounts = () => {
            const { desiredPeerIds, readyPeerIds } = lane.status().rtc;
            return { desired: desiredPeerIds.length, ready: readyPeerIds.length };
        };
        /** The accepted layout, and those it replaced with the stamp and the server's time of each replacement. */
        const readLayouts = () => ({
            accepted: lane.status().rtc.acceptedLayoutIdentity,
            replaced: readableLayoutTransitionsCache().readAllValues().flat().map((transition) => ({
                neighbors: transition.replaced.nextHopSessionIds,
                replacedBy: transition.replacedBy,
                replacedAtEpochMs: transition.replacedAtEpochMs
            }))
        });
        const sendWithRouting = async ({ marker, strategy, ttlMs }: NoticeInput) => {
            const handle = await notices.send(marker, { strategy, ttlMs, ack: 'all-logical-recipients' });
            const layouts = readLayouts();
            const { state, evidence } = (await handle.wait({ timeoutMs: ttlMs * 2 })).lifecycle;
            const hops = evidence.rtcHopAcceptance;
            return {
                outcome: { state, rtcHops: hops?.acceptedPeerIds.length },
                routing: { refusedPeerIds: hops?.refusedPeerIds, layouts }
            };
        };
        const send = async (input: NoticeInput) => (await sendWithRouting(input)).outcome;
        let reshapeSend: ReturnType<typeof sendWithRouting> | undefined;
        return {
            deliveries,
            readNeighborCounts,
            send,
            waitForReturn(): Promise<void> {
                returned = Promise.withResolvers<void>();
                return returned.promise;
            },
            /** Sends as soon as this page's own accepted layout leaves it one neighbor. The path's middle never sends. */
            sendOnceReshaped(input: NoticeInput): void {
                const reshaped = new Promise<void>((resolve) => {
                    const timer = setInterval(() => {
                        if (readNeighborCounts().desired === 1) {
                            clearInterval(timer);
                            resolve();
                        }
                    }, 20);
                });
                reshapeSend = reshaped.then(() => sendWithRouting(input));
            },
            readReshapeSend: () => reshapeSend,
            async shapeRoom(topology: object): Promise<void> {
                const response = await fetch(
                    `${apiBaseUrl}/api/state/apps/${roomRef.applicationId}/workspaces/${roomRef.workspaceId}` +
                        `/groups/${roomRef.groupId}/topology/config/requests/${crypto.randomUUID()}`,
                    {
                        method: 'PUT',
                        headers: {
                            'content-type': 'application/json',
                            authorization: `Bearer ${accessToken}`,
                            'x-client-id': clientId
                        },
                        body: JSON.stringify({ config: topology })
                    }
                );
                if (!response.ok) {
                    throw new Error(`Topology config was refused: ${response.status} ${await response.text()}`);
                }
            }
        };
    }, {
        packagesUrl,
        roomRef,
        createsRoom,
        apiBaseUrl: config.apiBaseUrl,
        username: user.username,
        password: user.password
    });
}
