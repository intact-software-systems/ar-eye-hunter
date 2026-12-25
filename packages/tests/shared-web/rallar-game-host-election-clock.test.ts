import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import type { RallarMessage } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { createRallarFacade, type RallarDirectorStatus } from '@shared-web/browser/rallar.ts';
import type { RallarRoomMember } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { createRallarGameMatchClock } from '@shared-web/game/match/rallar-game-match-clock.ts';
import { createRallarGameMatch, type RallarGameMatchHandle, type RallarGameRallarFacade } from '@shared-web/game/mod.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { compareTestDeadline } from './compare-test-deadline.ts';
import { createMessageDelivery } from './messages/test-message-delivery.ts';
import { createGameRoomStateFixture } from './rallar-game-room-state-fixture.ts';

const ROOM_REF: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const TOPIC_ID = 'game.topic';
const SERVER_START_EPOCH_MS = 1_800_000_000_000;
/**
 * The member whose reported capability scores higher. An election that counts no report picks the first by name,
 * `peer-a`, so only one that counts the reports elects this member.
 */
const BETTER_HOST_ID = 'peer-b';
/** Between two pages' reports, well inside the 15 s a capability report counts. */
const REPORTS_APART_MS = 300;

/** A member's side of the room: its device, its link to the server and its socket, which reaches every other page. */
interface MemberDevice {
    readonly sessionId: string;
    readonly receive: Set<(message: RallarMessage<never>) => Promise<void>>;
    /** The capability reports that left the page, as JSON. */
    readonly sentReports: string[];
    deviceAheadMs: number;
    readsServer: boolean;
    /** The server's answer to the page's next appointments; absent, it appoints the page. */
    refusal: Error | undefined;
}

interface MemberPage extends MemberDevice {
    readonly match: RallarGameMatchHandle<never, never, never, never>;
}

interface MemberPageInput {
    readonly sessionId: string;
    readonly deviceAheadMs: number;
}

const room = { serverEpochMs: SERVER_START_EPOCH_MS, pages: new Map<string, MemberPage>(), device: { aheadMs: 0 } };

beforeEach(() => {
    room.serverEpochMs = SERVER_START_EPOCH_MS;
    room.device.aheadMs = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => room.serverEpochMs + room.device.aheadMs);
});

afterEach(() => {
    room.pages.forEach((page) => page.match.stop());
    room.pages.clear();
    vi.restoreAllMocks();
});

describe('two members whose devices are 20 s apart after their director left', () => {
    it.each([
        { slower: 0, faster: 20_000 },
        { slower: -20_000, faster: 0 },
        { slower: -10_000, faster: 10_000 }
    ])('elect the same host: $slower and $faster ms from the server', async ({ slower, faster }) => {
        const pages = [
            await openPage({ sessionId: 'peer-a', deviceAheadMs: slower }),
            await openPage({ sessionId: 'peer-b', deviceAheadMs: faster })
        ];
        await reportInTurn(pages);

        expect(await electEach(pages)).toEqual({ 'peer-a': 'peer-b', 'peer-b': 'peer-b' });
        const answers = await Promise.all(pages.map((page) => onDevice(page, () => page.match.appointIfElected())));
        expect(answers.map(({ status }) => status)).toEqual(['not-elected', 'appointed']);
    });

    it('send reports the server dates, and count one no longer than its 15 s', async () => {
        const reporter = await openPage({ sessionId: 'peer-a', deviceAheadMs: 20_000 });
        const reader = await openPage({ sessionId: 'peer-b', deviceAheadMs: 0 });
        await reportInTurn([reporter]);
        expect(JSON.parse(reporter.sentReports[0])).toMatchObject({
            sentAtEpochMs: SERVER_START_EPOCH_MS,
            payload: { peerId: 'peer-a', reportedAtEpochMs: SERVER_START_EPOCH_MS }
        });

        room.serverEpochMs = SERVER_START_EPOCH_MS + 15_000;
        expect(await readReason(reader, 'peer-a')).toBe('fresh-capability');
        room.serverEpochMs += 1;
        expect(await readReason(reader, 'peer-a')).toBe('stale-capability');
    });
});

describe('a member page 20 s ahead that holds no server time', () => {
    it('neither reports nor elects before its first reading, and then elects as the others do', async () => {
        const present = await openPage({ sessionId: 'peer-a', deviceAheadMs: 0 });
        const joining = await openPage({ sessionId: 'peer-b', deviceAheadMs: 20_000 }, false);
        await reportInTurn([present, joining]);
        expect(joining.sentReports).toEqual([]);
        expect((await onDevice(joining, () => joining.match.election())).candidates).toEqual([]);
        expect((await onDevice(joining, () => joining.match.appointIfElected())).status).toBe('not-ready');

        // It could not place the sender of a report it heard before, so it hears the next one.
        joining.readsServer = true;
        await reportInTurn([present, joining]);
        expect(await electEach([present, joining])).toEqual({ 'peer-a': 'peer-b', 'peer-b': 'peer-b' });
    });

    it('elects no one through an outage, and the same host as the others after it', async () => {
        const steady = await openPage({ sessionId: 'peer-a', deviceAheadMs: 0 });
        const cutOff = await openPage({ sessionId: 'peer-b', deviceAheadMs: 20_000 });
        await reportInTurn([steady, cutOff]);

        cutOff.readsServer = false;
        expect((await onDevice(cutOff, () => cutOff.match.election())).host).toBeUndefined();
        cutOff.readsServer = true;
        expect(await electEach([steady, cutOff])).toEqual({ 'peer-a': 'peer-b', 'peer-b': 'peer-b' });
    });
});

describe('a member page whose appointment the server does not make', () => {
    it('answers a refusal as final, in the server\'s own words', async () => {
        const page = await openPage({ sessionId: 'peer-a', deviceAheadMs: 0 });
        page.refusal = toHttpError(400, toMutationFailureBody('Forbidden: Cannot appoint a fallback director while another director is active.', null));

        await expect(onDevice(page, () => page.match.appointIfElected())).resolves.toMatchObject({
            status: 'refused',
            reason: 'Cannot appoint a fallback director while another director is active.'
        });
    });

    it.each([
        ['an outage', () => toHttpError(503, 'upstream connect error'), 'The server answered 503.'],
        [
            'conflicts that used up its attempts',
            () =>
                toHttpError(
                    503,
                    toMutationFailureBody('The room changed too often.', {
                        kind: 'exhausted',
                        retryAfterMs: null,
                        attempts: 3,
                        lane: null,
                        queueAgeMs: null,
                        dueAgeMs: null
                    }, 503)
                ),
            'The room changed too often.'
        ],
        ['a lost connection', () => new TypeError('Failed to fetch'), 'Failed to fetch']
    ])('answers %s as a failure that may be tried again, without the request or its body', async (_name, toError, reason) => {
        const page = await openPage({ sessionId: 'peer-a', deviceAheadMs: 0 });
        page.refusal = toError();

        await expect(onDevice(page, () => page.match.appointIfElected())).resolves.toMatchObject({ status: 'failed', reason });
    });
});

/** Runs what a page does on its own device's clock. */
async function onDevice<T>(page: MemberPage, act: () => T | Promise<T>): Promise<T> {
    room.device.aheadMs = page.deviceAheadMs;
    return await act();
}

async function reportInTurn(pages: readonly MemberPage[]): Promise<void> {
    for (const page of pages) {
        await onDevice(page, () => page.match.reportCapability());
        room.serverEpochMs += REPORTS_APART_MS;
    }
}

/** The host each page elects, by page. */
async function electEach(pages: readonly MemberPage[]): Promise<Record<string, string | undefined>> {
    const elected: Record<string, string | undefined> = {};
    for (const page of pages) {
        elected[page.sessionId] = (await onDevice(page, () => page.match.election())).host?.peerId;
    }
    return elected;
}

async function readReason(page: MemberPage, peerId: string): Promise<string | undefined> {
    const election = await onDevice(page, () => page.match.election());
    return election.candidates.find((candidate) => candidate.peerId === peerId)?.reason;
}

async function openPage(input: MemberPageInput, readsServer = true): Promise<MemberPage> {
    const device: MemberDevice = { ...input, receive: new Set(), sentReports: [], readsServer, refusal: undefined };
    const rallar = createMemberFacade(device);
    const clock = createRallarGameMatchClock({
        server: {
            deadlineAfter: rallar.deadlineAfter,
            compareDeadline: (deadlineEpochMs) => device.readsServer ? compareTestDeadline(() => room.serverEpochMs)(deadlineEpochMs) : 'unavailable'
        },
        nowMonotonicMs: () => room.serverEpochMs - SERVER_START_EPOCH_MS,
        nowDeviceEpochMs: () => Date.now()
    });
    const page: MemberPage = Object.assign(device, {
        match: createRallarGameMatch<never, never, never, never>({
            rallar,
            protocol: 'test.game.v1',
            topicId: TOPIC_ID,
            roomRef: ROOM_REF,
            nowEpochMs: () => clock.nowEpochMs(),
            readCapability: () => ({ scoreBias: input.sessionId === BETTER_HOST_ID ? 100 : 0 })
        })
    });
    room.pages.set(input.sessionId, page);
    await onDevice(page, () => page.match.start());
    return page;
}

/** The room as one member's page holds it: two members, no director. */
function createMemberFacade(device: MemberDevice): RallarGameRallarFacade {
    const { sessionId } = device;
    const base = createRallarFacade();
    const subscribeNone = () => () => {};
    const roomState = createGameRoomStateFixture(ROOM_REF, [toMember('peer-a'), toMember('peer-b')]);
    const noDirector = (): RallarDirectorStatus => ({
        roomId: ROOM_REF.groupId,
        roomRef: ROOM_REF,
        role: 'none',
        state: 'none',
        isDirector: false,
        isFresh: false,
        active: false,
        freshness: 'none',
        nowEpochMs: room.serverEpochMs
    });
    return {
        deadlineAfter: (durationMs) => device.readsServer ? room.serverEpochMs + durationMs : undefined,
        session: () => ({
            clientId: toPrincipalId(sessionId),
            sessionId,
            username: sessionId,
            accessToken: 'token',
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        }),
        subscriptions: base.subscriptions,
        rooms: { ...base.rooms, state: () => roomState, onChange: subscribeNone },
        people: { ...base.people, onChange: subscribeNone },
        director: {
            ...base.director,
            status: noDirector,
            onStatus: subscribeNone,
            appoint: async () => {
                if (device.refusal) {
                    throw device.refusal;
                }
                return { ...noDirector(), isDirector: true, role: 'director' };
            },
            createRelay: () => {
                const refuse = () => Promise.reject(new Error('No test here sends on the director relay.'));
                return {
                    status: noDirector,
                    sendIntent: refuse,
                    sendOutput: refuse,
                    sendHeartbeat: refuse,
                    sendSnapshot: refuse,
                    requestSync: refuse,
                    stop: () => {}
                };
            }
        },
        rtc: { ...base.rtc, onStatus: subscribeNone },
        realtime: { ...base.realtime, onJson: subscribeNone },
        messages: {
            ...base.messages,
            ws: {
                ...base.messages.ws,
                send: async (send) => {
                    const sent = JSON.stringify(send.payload);
                    device.sentReports.push(sent);
                    await deliverToOthers(sessionId, send.typeId, sent);
                    room.device.aheadMs = device.deviceAheadMs;
                    return createMessageDelivery('ws', { kind: 'admitted', durable: false, queuedAttempts: 1 }).handle;
                },
                onMessage: (_selector, listener) => {
                    const receive = async (message: RallarMessage<never>) => await listener(message);
                    device.receive.add(receive);
                    return () => device.receive.delete(receive);
                }
            }
        },
        ws: base.ws
    };
}

async function deliverToOthers(senderId: string, typeId: string, resource: string): Promise<void> {
    const raw: ALMessage = {
        id: { v: 4, msgId: crypto.randomUUID(), ts: room.serverEpochMs, senderId, traceId: 'trace-host-election' },
        route: { topicId: TOPIC_ID, resourceId: 'capability', contextId: ROOM_REF.groupId },
        payload: { typeId, contentType: 'application/json', resource },
        targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM_REF }
    };
    for (const page of room.pages.values()) {
        if (page.sessionId === senderId) {
            continue;
        }
        for (const receive of page.receive) {
            await onDevice(page, () =>
                receive({
                    transport: 'ws',
                    typeId,
                    topicId: TOPIC_ID,
                    contextId: ROOM_REF.groupId,
                    resourceId: 'capability',
                    senderId,
                    traceId: raw.id.traceId,
                    payload: JSON.parse(resource) as never,
                    raw,
                    receivedAtEpochMs: Date.now(),
                    reply: () => Promise.reject(new Error('No test here replies.'))
                }));
        }
    }
}

function toMember(sessionId: string): RallarRoomMember {
    return {
        principalId: toPrincipalId(sessionId),
        username: sessionId,
        role: 'member',
        status: 'active',
        isOwner: false,
        isOnline: true,
        sessionIds: [sessionId],
        topicGrants: {}
    };
}

function toPrincipalId(sessionId: string): string {
    return `principal-of-${sessionId}`;
}

function toHttpError(status: number, bodyText: string): ApiHttpError {
    return new ApiHttpError('POST', '/api/state/groups/room-1/director/appoint/requests/request-1', status, bodyText);
}

function toMutationFailureBody(message: string, retry: object | null, status = 400): string {
    return JSON.stringify({
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'group-mutation-rejected',
        status,
        message,
        issues: null,
        denial: null,
        retry
    });
}
