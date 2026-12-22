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
/** More than the 15 s for which a replaced room layout stays routable. */
const OVERLAP_SKEW_MS = 20_000;
/** A tree of three members with at most two neighbors each is a path: one end's message reaches the other by a relay. */
const PATH_TOPOLOGY = { topologyKind: 'tree', degreeLimit: 2, meshParamK: 1 } as const;

test('a device clock that is wrong by more than a message lifetime loses no RTC message at its sender or its relay (D1166)', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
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
        await waitForNeighborCounts(members, [2, 2, 2]);
        await setSkew(members, -OVERLAP_SKEW_MS);
        await owner.evaluate(({ shapeRoom }, topology) => shapeRoom(topology), PATH_TOPOLOGY);
        const path = toRoomPath(members, await waitForNeighborCounts(members, [1, 1, 2]));
        // For a while after the reshape a sender still sends over the replaced full mesh as well.
        expect(await sendNotice(path, 'overlap', 'rtc')).toEqual({ state: 'acknowledged', rtcHops: 2 });
        await setSkew(members, 0);
        await expect.poll(
            () => sendNotice(path, 'control', 'rtc'),
            { timeout: 30_000 }
        ).toEqual({ state: 'acknowledged', rtcHops: 1 });

        const outcomes: Record<string, unknown> = {};
        const expected: Record<string, unknown> = {};
        for (const strategy of ['rtc', 'rtc-with-ws-fallback'] as const) {
            for (const skewMs of [SKEW_MS, -SKEW_MS]) {
                for (const skewed of ['sender', 'relay'] as const) {
                    const marker = `${strategy}, ${skewed} ${skewMs > 0 ? 'fast' : 'slow'}`;
                    // The clock moves while the page is connected, as when a device corrects its time.
                    await setSkew([path[skewed]], skewMs);
                    const outcome = await sendNotice(path, marker, strategy);
                    outcomes[marker] = {
                        ...outcome,
                        relay: await readCarriers(path.relay, marker),
                        farRecipient: await readCarriers(path.farRecipient, marker)
                    };
                    expected[marker] = {
                        state: 'acknowledged',
                        rtcHops: 1,
                        relay: ['rtc'],
                        farRecipient: ['rtc']
                    };
                    await setSkew([path[skewed]], 0);
                }
            }
        }
        expect(outcomes).toEqual(expected);
    }
    finally {
        await Promise.all([second.close(), third.close()]);
    }
});

async function sendNotice(path: RoomPath, marker: string, strategy: NoticeStrategy) {
    return await path.sender.evaluate(({ send }, input) => send(input), { marker, strategy, ttlMs: MESSAGE_TTL_MS });
}

async function setSkew(members: readonly Member[], skewMs: number): Promise<void> {
    await Promise.all(members.map((member) =>
        member.evaluate((_member, skew) => {
            window.deviceClockSkewMs = skew;
        }, skewMs)
    ));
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
    }, { timeout: 30_000 }).toEqual({ desired: expected, ready: expected });
    return ready;
}

/** A path's middle member has both others as neighbors; each end has only the middle one. */
function toRoomPath(members: readonly Member[], neighborCounts: readonly number[]): RoomPath {
    const [sender, farRecipient] = members.filter((_member, index) => neighborCounts[index] === 1);
    return { sender, farRecipient, relay: members[neighborCounts.indexOf(2)] };
}

async function openMember({ page, user, roomRef, createsRoom }: OpenMemberInput) {
    await page.addInitScript(() => {
        window.deviceClockSkewMs = 0;
        const SystemDate = Date;
        const readDeviceEpochMs = () => SystemDate.now() + window.deviceClockSkewMs;
        globalThis.Date = new Proxy(SystemDate, {
            construct: (target, values) =>
                Reflect.construct(target, values.length > 0 ? values : [readDeviceEpochMs()]),
            get: (target, key) => key === 'now' ? readDeviceEpochMs : Reflect.get(target, key)
        });
    });
    await page.goto(pageUrl);
    return await page.evaluateHandle(async ({ packagesUrl, roomRef, createsRoom, apiBaseUrl, username, password }) => {
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(
            packagesUrl + 'shared-web/browser/rallar.ts'
        );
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
        const lane = rallar.realtime.room({ roomRef });
        return {
            deliveries,
            readNeighborCounts() {
                const { desiredPeerIds, readyPeerIds } = lane.status().rtc;
                return { desired: desiredPeerIds.length, ready: readyPeerIds.length };
            },
            async send({ marker, strategy, ttlMs }: { marker: string; strategy: NoticeStrategy; ttlMs: number; }) {
                const handle = await notices.send(marker, { strategy, ttlMs, ack: 'all-logical-recipients' });
                const outcome = await handle.wait({ timeoutMs: ttlMs * 2 });
                const { state, evidence } = outcome.lifecycle;
                return { state, rtcHops: evidence.rtcHopAcceptance?.acceptedPeerIds.length };
            },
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
