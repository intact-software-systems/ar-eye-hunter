import type { RallarDirectorStatus } from '@shared-web/browser/director/rallar-director-facade.ts';
import type { RallarMessage, RallarMessageHandle, RallarTypedPayloadListener } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarRealtimeListener } from '@shared-web/browser/rallar-realtime.ts';
import type { RallarWsLifecycleListener } from '@shared-web/browser/rallar.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { isRallarGroupDirectorSessionActive, readRallarGroupDirectorFromSnapshot } from '@shared/api/group-director.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { changeRoomDirectorSuccession } from '@shared/api/room-directors/change-room-director-succession.ts';
import {
    observeRoomDirectorPresence,
    settleDirectorLeaseLoss
} from '@shared/api/room-directors/room-director-succession-presence.ts';
import {
    readRoomDirectorSuccession,
    type RoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';

import { decodeTownMatchFrame, TOWN_MATCH_CHANNEL, type TownMatchAction } from '../../../apps/grumpy-town/src/match/match-protocol.ts';
import { TownMatchSession } from '../../../apps/grumpy-town/src/match/town-match-session.ts';
import { townGroupPresence } from '../../../apps/grumpy-town/src/online/town-server.ts';
import type { PracticeInput } from '../../../apps/grumpy-town/src/practice-rules.ts';
import {
    createActiveGroupMemberFixture,
    createActiveGroupPresenceSessionFixture,
    createGroupSnapshotFixture
} from '../shared-web/authoritative-group-fixtures.ts';
import { createMessageDelivery } from '../shared-web/messages/test-message-delivery.ts';
import { createManualTimers } from '../shared/resilience/manual-timers.ts';

const ROOM: GroupRef = { applicationId: 'grumpy-town', workspaceId: 'default', groupId: 'square' };
const CLOSED_SOCKET = {
    connectState: 'idle',
    readyState: 'closed',
    isOpen: false,
    reconnecting: false,
    reconnectEnabled: false,
    reconnectAttempts: 0,
    maxReconnectAttempts: 0,
    reconnectExhausted: false
} as const;

/** `closed`: the page hears that its socket closed. `silent`: nothing arrives and nothing says so. */
export type TownOutage = 'closed' | 'silent';

/** One player's open page: its match, and the room as that page last heard of it. */
interface TownPage {
    readonly match: TownMatchSession;
    readonly messageListeners: Set<RallarTypedPayloadListener<string>>;
    readonly realtimeListeners: Set<RallarRealtimeListener<string>>;
    readonly socketListeners: Set<RallarWsLifecycleListener>;
    room: GroupSnapshot;
    outage: TownOutage | undefined;
    stopRenewal: () => void;
}

/**
 * A town on simulated time: every page runs the game's own match session over WebSocket, or over direct links once a
 * test opens them, and one room keeps presence leases and appoints hosts by the server's succession rules. Simpler than
 * the real one: a lost player leaves the room only when its lease ends, pages hear of a room change at the same instant,
 * and hosts send no heartbeat. A player's id is also its session's.
 */
export class SimulatedTown {
    private readonly timers = createManualTimers(1_000_000);
    private readonly pages = new Map<string, TownPage>();
    private room: GroupSnapshot;
    private matches = 0;
    private readonly sent: string[] = [];
    private readonly sentOverLinks: string[] = [];
    private nextLost: TownMatchAction['kind'] | undefined;
    private deliveries = 0;
    private isLost: () => boolean = () => false;
    private deliveryDelaysMs: readonly number[] = [30];
    private repeatDelayMs: number | undefined;
    private readonly extraDelaysMs = new Map<string, number>();
    private readonly roomNewsDelaysMs = new Map<string, number>();
    private readonly lastArrivals = new Map<string, number>();
    private links: 'none' | 'open' | 'dead' = 'none';
    private readonly linkDelaysMs = new Map<string, number>();
    private readonly withoutSocket = new Set<string>();
    private isLinkLost: () => boolean = () => false;

    constructor(owner: string) {
        this.room = createGroupSnapshotFixture({ ...ROOM, sessionIds: [owner] });
    }

    open(player: string): void {
        if (!this.room.members.some((member) => member.principalId === player)) {
            const member = createActiveGroupMemberFixture({
                ...ROOM,
                principalId: player,
                role: 'member',
                actorPrincipalId: player
            });
            this.room = { ...this.room, members: [...this.room.members, member] };
        }
        const messageListeners = new Set<RallarTypedPayloadListener<string>>();
        const realtimeListeners = new Set<RallarRealtimeListener<string>>();
        const socketListeners = new Set<RallarWsLifecycleListener>();
        const match = new TownMatchSession({
            browser: this.createBrowser(player, { messageListeners, realtimeListeners, socketListeners }),
            timers: this.timers,
            subtle: crypto.subtle,
            newMatchId: () => `match-${this.matches += 1}`
        }, ROOM);
        this.pages.set(player, {
            match,
            messageListeners,
            realtimeListeners,
            socketListeners,
            room: this.room,
            outage: undefined,
            stopRenewal: () => {}
        });
        this.renewPresence(player);
        match.start();
    }

    /**
     * The page is loaded again: the same player and session, with nothing of its match left. The server hears it leave at
     * once, and back `awayMs` later.
     */
    async reload(player: string, awayMs: number): Promise<void> {
        const page = this.pageOf(player);
        page.match.stop();
        page.stopRenewal();
        page.outage = 'closed';
        if (awayMs > 0) {
            this.hearLeave(player);
        }
        await this.pass(awayMs);
        this.open(player);
    }

    /** The server hears that the player's connection closed, instead of waiting for its lease to end. */
    hearLeave(player: string): void {
        const now = this.timers.nowMs();
        const left = this.room.activeSessions.find((session) => session.sessionId === player);
        if (left) {
            const metadata = observeRoomDirectorPresence(this.room.group.metadata, { ...left, expiresAtEpochMs: now }, now);
            this.publishRoom({
                ...this.room,
                activeSessions: this.room.activeSessions.filter((session) => session !== left),
                group: { ...this.room.group, metadata }
            });
        }
    }

    cutOff(player: string, outage: TownOutage): void {
        const page = this.pageOf(player);
        page.outage = outage;
        if (outage === 'closed') {
            for (const listener of page.socketListeners) {
                void listener({ kind: 'close', atEpochMs: this.timers.nowMs(), status: CLOSED_SOCKET });
            }
        }
    }

    bringBack(player: string): void {
        this.pageOf(player).outage = undefined;
        this.renewPresence(player);
    }

    /** The player's socket is closed and opens again by itself: the page stays connected and hears nothing of it. */
    loseSocket(player: string): void {
        this.withoutSocket.add(player);
    }

    restoreSocket(player: string): void {
        this.withoutSocket.delete(player);
    }

    /**
     * Each delivery takes the next of these, in turn, so one player's messages overtake another's. Those of one sender to
     * one player keep their order, as a socket's do.
     */
    delayDeliveries(delaysMs: readonly number[]): void {
        this.deliveryDelaysMs = delaysMs;
    }

    /** `dead`: every direct link still takes what a page sends, and nothing of it arrives. */
    setLinks(links: 'none' | 'open' | 'dead'): void {
        this.links = links;
    }

    /** What the sender gives its direct link to this recipient arrives after this long, instead of 30 ms. */
    delayLink(sender: string, recipient: string, delayMs: number): void {
        this.linkDelaysMs.set(`${sender}>${recipient}`, delayMs);
    }

    /** What this player sends through the server arrives this much later. */
    slowDown(player: string, delayMs: number): void {
        this.extraDelaysMs.set(player, delayMs);
    }

    /** The page of this player hears of a change of the room this much later than the others. */
    delayRoomNews(player: string, delayMs: number): void {
        this.roomNewsDelaysMs.set(player, delayMs);
    }

    /** What goes through the server arrives once more this much later, after newer messages. */
    repeatDeliveries(delayMs: number): void {
        this.repeatDelayMs = delayMs;
    }

    /** This share of what goes through the server never arrives; which messages looks random and repeats for a `seed`. */
    loseDeliveries(share: number, seed: number): void {
        this.isLost = createSeededLoss(share, seed);
    }

    /** The same for what goes over the direct links, whose sender hears of no loss. */
    loseOnLinks(share: number, seed: number): void {
        this.isLinkLost = createSeededLoss(share, seed);
    }

    /** The next message of this kind never arrives. */
    loseNext(kind: TownMatchAction['kind']): void {
        this.nextLost = kind;
    }

    /** How many match messages of this kind the pages have sent. */
    countSent(kind: TownMatchAction['kind']): number {
        return this.sent.filter((payload) => decodeTownMatchFrame(payload).right?.action.kind === kind).length;
    }

    /** How many times the direct links took a match message of this kind, once for each recipient. */
    countLinkSent(kind: TownMatchAction['kind']): number {
        return this.sentOverLinks.filter((payload) => decodeTownMatchFrame(payload).right?.action.kind === kind).length;
    }

    /** Whether the server's room still counts the player as present. */
    lists(player: string): boolean {
        return this.room.activeSessions.some((session) => session.sessionId === player && session.expiresAtEpochMs > this.timers.nowMs());
    }

    view(player: string): TownMatchSession.View {
        return this.pageOf(player).match.getView();
    }

    /** Whether the page has nothing left to say or to agree on, so that it may load itself again. */
    isAtReloadSafePoint(player: string): boolean {
        return this.pageOf(player).match.isAtReloadSafePoint();
    }

    act(player: string, intent: TownMatchSession.Intent): Promise<void> {
        return this.pageOf(player).match.act(intent);
    }

    /** The page sends these controls until it is given others. */
    setControls(player: string, controls: PracticeInput): void {
        this.pageOf(player).match.setControls(controls);
    }

    host(player: string): Promise<void> {
        return this.pageOf(player).match.appoint();
    }

    pass(durationMs: number): Promise<void> {
        return this.timers.advance(durationMs);
    }

    /** Answers how long it took, or fails once `limitMs` has passed. */
    async until(what: string, reached: () => boolean, limitMs: number): Promise<number> {
        const startedAt = this.timers.nowMs();
        while (!reached()) {
            if (this.timers.nowMs() - startedAt >= limitMs) {
                throw new Error(`Not within ${limitMs} ms: ${what}. ${this.describe()}`);
            }
            await this.timers.advance(100);
        }
        return this.timers.nowMs() - startedAt;
    }

    stop(): void {
        for (const page of this.pages.values()) {
            page.stopRenewal();
            page.match.stop();
        }
    }

    private describe(): string {
        return [...this.pages.keys()].map((player) => {
            const { match, recovering, observing, isDirector } = this.view(player);
            return `${player}: ${match?.matchId} ${match?.phase} ${match?.tick}` +
                `${recovering ? ' paused' : ''}${observing ? ' watching' : ''}${isDirector ? ' host' : ''}`;
        }).join('; ');
    }

    private pageOf(player: string): TownPage {
        const page = this.pages.get(player);
        if (!page) {
            throw new Error(`${player} has no page.`);
        }
        return page;
    }

    private renewPresence(player: string): void {
        const page = this.pageOf(player);
        if (page.outage) {
            return;
        }
        const now = this.timers.nowMs();
        const session = {
            ...createActiveGroupPresenceSessionFixture({ ...ROOM, principalId: player, sessionId: player }),
            expiresAtEpochMs: now + townGroupPresence.leaseMs
        };
        this.publishRoom({
            ...this.room,
            activeSessions: [...this.room.activeSessions.filter((other) => other.sessionId !== player), session],
            group: { ...this.room.group, metadata: observeRoomDirectorPresence(this.room.group.metadata, session, now) }
        });
        page.stopRenewal();
        page.stopRenewal = this.timers.schedule(() => this.renewPresence(player), townGroupPresence.renewalIntervalMs);
    }

    private publishRoom(room: GroupSnapshot): void {
        this.room = room;
        for (const [player, page] of this.pages) {
            const delayMs = this.roomNewsDelaysMs.get(player) ?? 0;
            if (page.outage) {
                continue;
            }
            if (delayMs === 0) {
                page.room = room;
                continue;
            }
            this.timers.schedule(() => {
                page.room = room;
            }, delayMs);
        }
    }

    private readDirector(player: string): RallarDirectorStatus {
        const { room, outage } = this.pageOf(player);
        const nowEpochMs = this.timers.nowMs();
        const appointment = readRallarGroupDirectorFromSnapshot(room);
        const active = isRallarGroupDirectorSessionActive(room, appointment, nowEpochMs);
        const isFresh = active && outage !== 'closed';
        return {
            roomRef: ROOM,
            role: appointment ? appointment.sessionId === player ? 'director' : 'client' : 'none',
            state: isFresh ? 'fresh' : 'stale',
            appointment,
            isDirector: isFresh && appointment?.sessionId === player,
            isFresh,
            active,
            freshness: isFresh ? 'fresh' : 'stale',
            nowEpochMs
        };
    }

    private changeDirector(player: string, command: RoomDirectorSuccession.Command) {
        const nowEpochMs = this.timers.nowMs();
        const result = changeRoomDirectorSuccession({
            snapshot: this.room,
            actor: { principalId: player, sessionId: player },
            command,
            nowEpochMs
        });
        if (!('metadata' in result)) {
            throw new Error(result.message);
        }
        this.publishRoom({ ...this.room, group: { ...this.room.group, metadata: result.metadata } });
        return {
            revision: 1,
            appointment: readRallarGroupDirectorFromSnapshot(this.room) ?? null,
            succession: readRoomDirectorSuccession(result.metadata)
        };
    }

    /** Gives the message to the direct link of every other player, and answers whose link took it. */
    private deliverDirectly(sender: string, payload: string): readonly string[] {
        const reachable = this.links === 'none' ? [] : [...this.pages.keys()].filter((player) => player !== sender);
        this.sentOverLinks.push(...reachable.map(() => payload));
        for (const recipient of this.links === 'open' ? reachable.filter(() => !this.isLinkLost()) : []) {
            this.timers.schedule(async () => {
                const page = this.pageOf(recipient);
                if (!page.outage) {
                    const message = {
                        peerId: sender,
                        laneId: 'realtime',
                        data: payload,
                        event: new MessageEvent<string>('message', { data: payload }),
                        receivedAtEpochMs: this.timers.nowMs()
                    };
                    await Promise.all([...page.realtimeListeners].map((listener) => listener(message)));
                }
            }, this.linkDelaysMs.get(`${sender}>${recipient}`) ?? 30);
        }
        return reachable;
    }

    private deliver(sender: string, payload: string, recipients: readonly string[]): void {
        this.sent.push(payload);
        if (decodeTownMatchFrame(payload).right?.action.kind === this.nextLost) {
            this.nextLost = undefined;
            return;
        }
        const raw = newALUnicastMessage({
            senderId: sender,
            createdAtEpochMs: this.timers.nowMs(),
            route: { topicId: TOWN_MATCH_CHANNEL.topicId, contextId: ROOM.groupId, resourceId: ROOM.groupId },
            typeId: TOWN_MATCH_CHANNEL.typeId,
            resource: payload,
            toPeerId: sender,
            options: { groupRef: ROOM }
        });
        const message: RallarMessage<string> = {
            transport: 'ws',
            typeId: raw.payload.typeId,
            ...raw.route,
            senderId: sender,
            traceId: raw.id.traceId,
            payload,
            raw,
            receivedAtEpochMs: this.timers.nowMs(),
            reply: () => Promise.reject(new Error('A town sends no replies.'))
        };
        for (const recipient of recipients) {
            const path = `${sender}>${recipient}`;
            if (this.isLost()) {
                continue;
            }
            const delayMs = this.deliveryDelaysMs[(this.deliveries += 1) % this.deliveryDelaysMs.length] +
                (this.extraDelaysMs.get(sender) ?? 0);
            const arrivesAtMs = Math.max(this.timers.nowMs() + delayMs, this.lastArrivals.get(path) ?? 0);
            this.lastArrivals.set(path, arrivesAtMs);
            const waitMs = arrivesAtMs - this.timers.nowMs();
            for (const arrivalMs of this.repeatDelayMs === undefined ? [waitMs] : [waitMs, waitMs + this.repeatDelayMs]) {
                this.timers.schedule(async () => {
                    const page = this.pages.get(recipient);
                    if (page && !page.outage && !this.withoutSocket.has(recipient)) {
                        await Promise.all([...page.messageListeners].map((listener) => listener(payload, message)));
                    }
                }, arrivalMs);
            }
        }
    }

    /** How a fast message ends whose socket is closed. */
    private failWithoutRoute(): RallarMessageHandle {
        const noRoute = { reason: 'no-route', detail: 'WS socket is not open.' } as const;
        const { handle, registry } = createMessageDelivery('ws', { kind: 'unroutable', ...noRoute });
        registry.record({
            kind: 'attempts-exhausted',
            msgId: handle.msgId,
            carrier: 'ws',
            atMs: this.timers.nowMs(),
            ...noRoute,
            traceId: 'trace-test-message-delivery'
        });
        return handle;
    }

    private createBrowser(
        player: string,
        { messageListeners, realtimeListeners, socketListeners }: Pick<TownPage, 'messageListeners' | 'realtimeListeners' | 'socketListeners'>
    ) {
        const requireNetwork = () => {
            if (this.pageOf(player).outage) {
                throw new Error('Failed to fetch');
            }
        };
        const browser = {
            compareDeadline: (deadline: number) => this.timers.nowMs() < deadline ? 'before' : 'at-or-after',
            deadlineAfter: (durationMs: number) => this.timers.nowMs() + durationMs,
            isConnected: () => this.pageOf(player).outage !== 'closed',
            session: () => ({ clientId: player, sessionId: player, username: player, accessToken: '', expiresAtEpochMs: Infinity }),
            rooms: {
                current: () => this.pageOf(player).room,
                state: () => ({ rooms: [], members: [] }),
                changeDirector: async (_room: GroupRef, command: RoomDirectorSuccession.Command) => {
                    requireNetwork();
                    return this.changeDirector(player, command);
                },
                session: () => ({
                    refresh: async () => {
                        requireNetwork();
                        const metadata = settleDirectorLeaseLoss(this.room.group.metadata, this.timers.nowMs());
                        this.pageOf(player).room = { ...this.room, group: { ...this.room.group, metadata } };
                    }
                })
            },
            director: { status: () => this.readDirector(player), createRelay: () => ({ stop() {} }) },
            messages: {
                room: () => ({
                    onWs: (listener: RallarTypedPayloadListener<string>) => {
                        messageListeners.add(listener);
                        return () => messageListeners.delete(listener);
                    },
                    sendWs: async (payload: string, options: { readonly recipientPeerIds: readonly string[]; }) => {
                        if (this.pageOf(player).outage === 'closed') {
                            throw new Error('The socket is closed.');
                        }
                        if (this.withoutSocket.has(player)) {
                            return this.failWithoutRoute();
                        }
                        if (!this.pageOf(player).outage) {
                            this.deliver(player, payload, options.recipientPeerIds);
                        }
                        return createMessageDelivery('ws', { kind: 'admitted', durable: false, queuedAttempts: 1 }).handle;
                    }
                })
            },
            realtime: {
                room: () => ({
                    on: (listener: RallarRealtimeListener<string>) => {
                        realtimeListeners.add(listener);
                        return () => realtimeListeners.delete(listener);
                    },
                    send: async (payload: string) => {
                        const peerIds = this.pageOf(player).outage ? [] : this.deliverDirectly(player, payload);
                        return {
                            results: peerIds.map((peerId) => ({ peerId, laneId: 'realtime', result: { status: 'sent', bufferedAmount: 0 } }))
                        };
                    }
                })
            },
            rtc: { disconnectPeer() {} },
            ws: {
                onLifecycle: (listener: RallarWsLifecycleListener) => {
                    socketListeners.add(listener);
                    return () => socketListeners.delete(listener);
                }
            }
        };
        // The match uses this much of the facade; a full fake would hide which part.
        return browser as object as TownMatchSession.Dependencies['browser'];
    }
}

function createSeededLoss(share: number, seed: number): () => boolean {
    let state = seed;
    return () => {
        state = (state * 48_271) % 2_147_483_647;
        return state / 2_147_483_647 < share;
    };
}
