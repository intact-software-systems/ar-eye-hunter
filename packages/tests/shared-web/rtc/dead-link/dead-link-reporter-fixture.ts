import { onTestFinished, vi } from 'vitest';

import { startBrowserRtcDeadLinkReporter } from '@shared-web/browser/rtc/dead-link/start-browser-rtc-dead-link-reporter.ts';
import { newALUntargetedMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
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
import { createDefaultTimers, type Timers } from '@shared/resilience/timers.ts';
import { decodeRtcDeadLinkReportRequest, type RtcDeadLinkReportRequest } from '@shared/rtc/rtc-dead-link-report-request.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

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

export const SELF = 'z-self';
export const NEIGHBOUR = 'b-neighbour';
export const OTHER = 'c-other';

export namespace DeadLinkReporterFixture {
    export interface Options {
        /** The room this page signed in for as a guest. */
        readonly guestRoom?: GroupRef;
        /** Throws while the page cannot tell the server's time. */
        readonly creationNowEpochMs?: () => number;
    }

    /** What a test changes of the room beside who is in it. */
    export type RoomChange = Partial<Pick<GroupSnapshot['group'], 'lifecycleState' | 'memberPolicy'>>;
}

/** A page in one room, over a real server connection, a real group manager and simulated native RTC connections. */
export class DeadLinkReporterFixture {
    readonly manager: WebRtcGroupManager;
    readonly connections: WebRtcConnectionService;
    readonly #acceptedOverlays = new LatestRepository<string, OverlayInfo>();
    readonly #nativePeer: (peerId: string) => SimulatedNativeRtcPeerConnection;
    readonly #client: JsonWebSocketClient;
    readonly #sockets: TestWebSocket[] = [];
    readonly #lifetime = new AbortController();
    readonly #pendingTimers = new Set<symbol>();
    #group = createActiveGroup(1, [SELF, NEIGHBOUR, OTHER]);
    #version = 1;

    private constructor(client: JsonWebSocketClient, options: DeadLinkReporterFixture.Options) {
        this.#client = client;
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
            timers: this.#countingTimers(),
            signal: this.#lifetime.signal
        });
        this.manager = new WebRtcGroupManager(this.connections, ledger, {
            onOverlayAdopted: async () => {},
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
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
        vi.stubGlobal('WebSocket', TestWebSocket);
        const client = new JsonWebSocketClient('ws://dead-link', createPassThroughTransportFaultPort());
        const fixture = new DeadLinkReporterFixture(client, options);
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

    async adoptLayout(neighbours: readonly string[]): Promise<void> {
        this.#version += 1;
        this.#acceptedOverlays.set(
            toScopedOverlayId(this.#group.group),
            createOverlayInfo(this.#group, neighbours, this.#version)
        );
        await this.manager.acceptGroupUpdate(this.#group);
        await this.manager.notifyOverlayTopologyChanged();
    }

    /** The room as the server states it next: who is in it, and what a test changes of it. */
    async acceptRoom(sessionIds: readonly string[], group: DeadLinkReporterFixture.RoomChange = {}): Promise<void> {
        this.#version += 1;
        const next = createActiveGroup(this.#version, sessionIds);
        this.#group = { ...next, group: { ...next.group, ...group } };
        await this.manager.acceptGroupUpdate(this.#group);
    }

    get roomRef(): GroupRef {
        const { applicationId, workspaceId, groupId } = this.#group.group;
        return { applicationId, workspaceId, groupId };
    }

    async openLane(peerId: string): Promise<void> {
        const native = this.#nativePeer(peerId);
        native.setConnected();
        await native.channels[0]!.open();
        await vi.advanceTimersByTimeAsync(0);
    }

    async closeLane(peerId: string): Promise<void> {
        await this.#nativePeer(peerId).channels[0]!.close();
        await vi.advanceTimersByTimeAsync(0);
    }

    /** The native connection ends and the page removes it before any close of its lane is heard. */
    async loseConnectionBeforeLaneClose(peerId: string): Promise<void> {
        const native = this.#nativePeer(peerId);
        native.connectionState = 'closed';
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
            .map((frame) => decodePersistedALMessage(frame))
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

    #countingTimers(): Timers {
        const timers = createDefaultTimers();
        return {
            nowMs: timers.nowMs,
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
}

function createActiveGroup(membershipVersion: number, memberSessionIds: readonly string[]): GroupSnapshot {
    const snapshot = createGroupSnapshot({ groupId: 'room', membershipVersion, memberSessionIds });
    return { ...snapshot, group: { ...snapshot.group, lifecycleState: 'active' } };
}
