import { onTestFinished, vi } from 'vitest';

import { startBrowserRtcDeadLinkReporter } from '@shared-web/browser/rtc/dead-link/start-browser-rtc-dead-link-reporter.ts';
import { newALUntargetedMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { SLIM_FORM_MARKER } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';
import {
    createDefaultInMemoryALInboundRuntimeStores,
    createDefaultInMemoryALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { AppTopics, type OverlayInfo } from '@shared/api/api-config.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toOverlayLayoutIdentity } from '@shared/repository/to-overlay-layout-identity.ts';
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';
import { decodeRtcDeadLinkReportRequest, type RtcDeadLinkReportRequest } from '@shared/rtc/rtc-dead-link-report-request.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { decodeSentALMessage } from '../../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    type SimulatedNativeRtcPeerConnection
} from '../../../shared/native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../../../shared/ungated-test-peer-admission.ts';
import {
    createGroupSnapshot,
    createOverlayInfo,
    createTestGroupPeerLedger
} from '../../../shared/web-rtc-group-manager-test-fixture.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';
import { AnsweringServerDouble } from './answering-server-double.ts';

export const SELF = 'z-self';
export const NEIGHBOUR = 'b-neighbour';
export const OTHER = 'c-other';

const ROOM = 'room';

export namespace DeadLinkReporterFixture {
    export interface Options {
        /** The room this page signed in for as a guest. */
        readonly guestRoom?: GroupRef;
        /** Throws while the page cannot tell the server's time. */
        readonly creationNowEpochMs?: () => number;
    }

    /** What a test changes of the room beside who is in it. */
    export type RoomChange = Partial<Pick<GroupSnapshot['group'], 'acceptedLayoutIdentity' | 'lifecycleState' | 'memberPolicy' | 'workspaceId'>>;

    export interface LayoutChange {
        /** The room the layout is of, the first one unless stated. */
        readonly groupId?: string;
        readonly overlay?: Partial<Pick<OverlayInfo, 'provenance'>>;
    }
}

/** A page in its rooms, over a real server connection, a real group manager and simulated native RTC connections. */
export class DeadLinkReporterFixture {
    readonly server: AnsweringServerDouble;
    readonly manager: WebRtcGroupManager;
    readonly connections: WebRtcConnectionService;
    readonly #acceptedOverlays = new LatestRepository<string, OverlayInfo>();
    readonly #nativePeer: (peerId: string) => SimulatedNativeRtcPeerConnection;
    readonly #client: JsonWebSocketClient;
    readonly #sockets: TestWebSocket[] = [];
    readonly #lifetime = new AbortController();
    readonly #pendingTimers = new Set<symbol>();
    readonly #stayNumbers = new Map<string, number>();
    readonly #groups = new Map([[ROOM, this.#createActiveGroup(ROOM, 1, [SELF, NEIGHBOUR, OTHER])]]);
    #version = 1;

    private constructor(
        client: JsonWebSocketClient,
        server: AnsweringServerDouble,
        options: DeadLinkReporterFixture.Options
    ) {
        this.#client = client;
        this.server = server;
        const runtime = installNativeRtcRuntime();
        const queueEngine = new InboxOutboxEngine();
        const webSocketQueueBox = createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            queueEngine,
            socket: client,
            outbox: new InMemoryQueueBox(),
            sessionId: SELF,
            serverPeerId: 'server',
            inboundStores: createDefaultInMemoryALInboundRuntimeStores({ namespace: 'dead-link' }),
            outboundStores: createDefaultInMemoryALOutboundRuntimeStores({
                namespace: 'dead-link',
                decodePrepared: decodeALOutboundTransportMessage
            })
        });
        const rtc = createNativeRtcConnectionFixture(
            {
                sessionId: SELF,
                token: 'token',
                iceCandidates: { iceServers: [], expiresAtEpochMs: Number.MAX_SAFE_INTEGER },
                dataChannelName: 'room',
                rtcSignalingTopicId: 'rtc'
            },
            runtime,
            { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
        );
        this.connections = rtc.service;
        this.#nativePeer = rtc.nativePeer;
        const ledger = createTestGroupPeerLedger(SELF, {
            groupCache: new LatestRepository<string, GroupSnapshot>(),
            acceptedOverlayCache: this.#acceptedOverlays
        });
        const reporter = startBrowserRtcDeadLinkReporter({
            session: { sessionId: SELF, guestRoom: options.guestRoom },
            ledger,
            connections: this.connections,
            webSocketQueueBox,
            createMessage: newALUntargetedMessage,
            creationNowEpochMs: options.creationNowEpochMs ?? Date.now,
            newReportId: crypto.randomUUID.bind(crypto),
            serverPeerId: 'server',
            nowMonotonicMs: () => performance.now(),
            timers: this.#countingTimers(),
            signal: this.#lifetime.signal
        });
        this.manager = new WebRtcGroupManager(this.connections, ledger, {
            onReconcilePassEnded: () => reporter?.observeLinks(),
            timers: createDefaultTimers()
        });
        this.manager.startReconcileWakes();
        onTestFinished(async () => {
            this.end();
            this.manager.stopReconcileWakes();
            rtc.dispose();
            await Promise.all([webSocketQueueBox.close(), queueEngine.stop()]);
            runtime.dispose();
            TestWebSocket.instances.length = 0;
            vi.useRealTimers();
        });
    }

    /** The page has joined the room and its layout names the given neighbours; none of their lanes is open yet. */
    static async start(
        neighbours: readonly string[],
        options: DeadLinkReporterFixture.Options = {}
    ): Promise<DeadLinkReporterFixture> {
        vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
        const server = new AnsweringServerDouble();
        server.install();
        const client = new JsonWebSocketClient('ws://dead-link', createPassThroughTransportFaultPort());
        const fixture = new DeadLinkReporterFixture(client, server, options);
        await fixture.connect();
        await fixture.adoptLayout(neighbours);
        return fixture;
    }

    async connect(): Promise<void> {
        const connected = this.#client.connect();
        await vi.advanceTimersByTimeAsync(0);
        const socket = TestWebSocket.instances.at(-1)!;
        this.#sockets.push(socket);
        socket.open();
        await connected;
    }

    dropServerConnection(): void {
        this.#sockets.at(-1)!.disconnect(4000, 'dropped');
    }

    /** The server connection is closing: it takes no message any more, and its close is not heard yet. */
    startServerConnectionClose(): void {
        this.#sockets.at(-1)!.readyState = TestWebSocket.CLOSING;
    }

    /** The user or the network sets the device's clock. */
    changeDeviceClock(byMs: number): void {
        vi.setSystemTime(Date.now() + byMs);
    }

    async adoptLayout(neighbours: readonly string[], change: DeadLinkReporterFixture.LayoutChange = {}): Promise<void> {
        const group = this.#groups.get(change.groupId ?? ROOM)!;
        this.#version += 1;
        const overlay = { ...createOverlayInfo(group, neighbours, this.#version), ...change.overlay };
        this.#acceptedOverlays.set(toScopedOverlayId(group.group), overlay);
        const naming = toRoomNaming(group, overlay);
        this.#groups.set(group.group.groupId, naming);
        await this.manager.acceptGroupUpdate(naming);
        await this.manager.notifyOverlayTopologyChanged();
    }

    /** The room names a newer layout, which has not arrived: the page holds its own until then. */
    async nameNewerLayout(): Promise<void> {
        const group = this.#groups.get(ROOM)!.group;
        const held = toOverlayLayoutIdentity(this.#acceptedOverlays.read(toScopedOverlayId(group))!);
        await this.acceptRoom([SELF, NEIGHBOUR, OTHER], {
            acceptedLayoutIdentity: { ...held, state: 'active', version: held.version + 1 }
        });
    }

    /** The page holds no layout of the room any more. */
    async loseLayout(groupId = ROOM): Promise<void> {
        this.#acceptedOverlays.delete(toScopedOverlayId(this.#groups.get(groupId)!.group));
        await this.manager.notifyOverlayTopologyChanged();
    }

    /** The room as the server states it next: who is in it, and what a test changes of it. */
    async acceptRoom(
        sessionIds: readonly string[],
        group: DeadLinkReporterFixture.RoomChange = {},
        groupId = ROOM
    ): Promise<void> {
        this.#version += 1;
        const next = this.#createActiveGroup(groupId, this.#version, sessionIds);
        const held = this.#acceptedOverlays.read(toScopedOverlayId(next.group));
        const naming = toRoomNaming(next, held);
        const accepted = { ...naming, group: { ...naming.group, ...group } };
        this.#groups.set(groupId, accepted);
        await this.manager.acceptGroupUpdate(accepted);
    }

    /** The player left the first room and came back under the same session id, as after a reload or a lost connection. */
    async startNewStay(sessionId: string): Promise<void> {
        this.#stayNumbers.set(sessionId, (this.#stayNumbers.get(sessionId) ?? 1) + 1);
        await this.acceptRoom(this.#groups.get(ROOM)!.activeSessions.map((session) => session.sessionId));
    }

    async leaveRoom(groupId = ROOM): Promise<void> {
        await this.manager.delete(this.roomRefOf(groupId));
    }

    /** The page is in one more room, with these players as its neighbours. */
    async joinRoom(groupId: string, neighbours: readonly string[]): Promise<void> {
        await this.acceptRoom([SELF, ...neighbours], {}, groupId);
        await this.adoptLayout(neighbours, { groupId });
    }

    get roomRef(): GroupRef {
        return this.roomRefOf(ROOM);
    }

    roomRefOf(groupId: string): GroupRef {
        const { applicationId, workspaceId } = this.#groups.get(groupId)!.group;
        return { applicationId, workspaceId, groupId };
    }

    async openLane(peerId: string): Promise<void> {
        const native = this.#nativePeer(peerId);
        native.setConnected();
        await native.channels.at(-1)!.open();
        await vi.advanceTimersByTimeAsync(0);
    }

    async closeLane(peerId: string): Promise<void> {
        await this.#nativePeer(peerId).channels.at(-1)!.close();
        await vi.advanceTimersByTimeAsync(0);
    }

    /** Chromium lets the open channel fall back to `connecting` without an event; its lane reads as not open (D1304). */
    async letLaneFallBack(peerId: string): Promise<void> {
        this.#nativePeer(peerId).channels.at(-1)!.readyState = 'connecting';
        await this.manager.notifyOverlayTopologyChanged();
        await vi.advanceTimersByTimeAsync(0);
    }

    /** The neighbour closed the connection: its lanes close, while the native connection still says connected. */
    async closeByNeighbour(peerId: string): Promise<void> {
        this.#nativePeer(peerId).endSctpAssociation();
        await this.closeLane(peerId);
    }

    /** Packets are lost for a moment: the native connection says disconnected, and its lanes stay open. */
    async disturbConnection(peerId: string): Promise<void> {
        const native = this.#nativePeer(peerId);
        native.connectionState = 'disconnected';
        native.onconnectionstatechange?.call(native, new Event('connectionstatechange'));
        await vi.advanceTimersByTimeAsync(0);
    }

    async advance(ms: number): Promise<void> {
        await vi.advanceTimersByTimeAsync(ms);
    }

    end(): void {
        this.#lifetime.abort();
    }

    messages(): readonly ALMessage[] {
        return this.#sockets.flatMap((socket) => socket.sent)
            .filter((frame) => frame.startsWith(SLIM_FORM_MARKER))
            .map((frame) => decodeSentALMessage(frame))
            .filter((message) => message.route.topicId === AppTopics.rtcDeadLink);
    }

    reports(): readonly RtcDeadLinkReportRequest[] {
        return this.messages().map((message) => decodeRtcDeadLinkReportRequest(JSON.parse(message.payload.resource)));
    }

    reportedPeerIds(): readonly string[] {
        return this.reports().map((report) => report.reportedSessionId);
    }

    pendingReporterTimerCount(): number {
        return this.#pendingTimers.size;
    }

    #countingTimers(): Pick<Timers, 'schedule'> {
        const timers = createDefaultTimers();
        return {
            schedule: (run, delayMs) => {
                const pending = Symbol();
                this.#pendingTimers.add(pending);
                const cancel = timers.schedule(() => {
                    this.#pendingTimers.delete(pending);
                    return run();
                }, delayMs);
                return () => {
                    this.#pendingTimers.delete(pending);
                    cancel();
                };
            }
        };
    }

    #createActiveGroup(groupId: string, membershipVersion: number, memberSessionIds: readonly string[]): GroupSnapshot {
        const snapshot = createGroupSnapshot({ groupId, membershipVersion, memberSessionIds });
        return {
            ...snapshot,
            group: { ...snapshot.group, lifecycleState: 'active' },
            activeSessions: snapshot.activeSessions.map((session) => {
                const stayNumber = this.#stayNumbers.get(session.sessionId) ?? 1;
                return { ...session, generationId: `stay-${stayNumber}`, generationVersion: stayNumber };
            })
        };
    }
}

/** The server's room names the layout in force: a change of the room alone names no other. */
function toRoomNaming(room: GroupSnapshot, overlay: OverlayInfo | undefined): GroupSnapshot {
    const acceptedLayoutIdentity = overlay === undefined ? null : toOverlayLayoutIdentity(overlay);
    return { ...room, group: { ...room.group, acceptedLayoutIdentity } };
}
