import { RoomViewAudience } from '@shared-server/rallar-system/room-viewing/room-view-audience.ts';
import { RoomViewRelay } from '@shared-server/rallar-system/room-viewing/room-view-relay.ts';
import { RoomViewingReader } from '@shared-server/rallar-system/room-viewing/room-viewing-reader.ts';
import { ROOM_VIEW_TOPIC } from '@shared/api/room-viewing/room-view.ts';
import { SessionViewObservers } from '@shared/services/ws-queue-box-server/session-view-observers.ts';
import { vi } from 'vitest';

import { createLiveValue } from '../communication/fast-message-fixture.ts';
import { advance, startPair, type TestCluster, type TestProcess } from '../replica-link/replica-link-test-cluster.ts';
import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import type { RoomViewingFixture } from './room-viewing-fixture.ts';

/** What one viewer's connection was sent, and how it ended. */
export interface TestViewer {
    readonly frames: string[];
    closed: { readonly code: number; readonly reason: string; } | null;
    readonly leave: () => void;
}

export class RoomViewProcess {
    readonly audience: RoomViewAudience;
    readonly relay: RoomViewRelay;
    readonly reader: RoomViewingReader;
    readonly link: TestProcess;
    private readonly observers = new SessionViewObservers();
    private readonly room: RoomViewingFixture;
    private seenMessages = 0;

    constructor(room: RoomViewingFixture, link: TestProcess) {
        this.room = room;
        this.link = link;
        const { timers, service } = link;
        this.reader = new RoomViewingReader({ groups: room.groups, viewings: room.viewings, timers, nowEpochMs: Date.now });
        this.audience = new RoomViewAudience({ reader: this.reader, observers: this.observers, timers });
        this.relay = new RoomViewRelay({ reader: this.reader, audience: this.audience, links: service, nowEpochMs: Date.now });
    }

    watch(viewingId: string): TestViewer {
        const place = this.audience.take(viewingId)!;
        const viewer: TestViewer = { frames: [], closed: null, leave: () => place.leave() };
        place.join({
            offer: (frame) => viewer.frames.push(frame),
            write: (frame) => viewer.frames.push(frame),
            close: (code, reason) => {
                viewer.closed = { code, reason };
                place.leave();
            }
        });
        return viewer;
    }

    /** What the router hands on once it admitted the message as the session's. */
    async send(sessionId: string, view: object, subjectId = 'match-1'): Promise<void> {
        const message = createLiveValue('view', { topicId: ROOM_VIEW_TOPIC, senderId: sessionId, room: PLAYERS_ROOM });
        await this.relay.acceptSent(message, { subjectId, view });
    }

    /** Hands the process the messages that were committed since the last call, as its queue reader or its notices do. */
    async learnOfChanges(): Promise<void> {
        const messages = await this.room.readOutboxMessages();
        messages.slice(this.seenMessages).forEach((message) => this.observers.acceptCommitted(message));
        this.seenMessages = messages.length;
    }
}

/** Two API processes on one database, joined by a link. */
export class RoomViewProcesses {
    readonly cluster: TestCluster;
    readonly first: RoomViewProcess;
    readonly second: RoomViewProcess;

    constructor(room: RoomViewingFixture, { cluster, a, b }: Awaited<ReturnType<typeof startPair>>) {
        this.cluster = cluster;
        this.first = new RoomViewProcess(room, a);
        this.second = new RoomViewProcess(room, b);
    }

    async learnOfChanges(): Promise<void> {
        await Promise.all([this.first.learnOfChanges(), this.second.learnOfChanges()]);
    }

    async until(condition: () => boolean): Promise<void> {
        await vi.waitUntil(async () => {
            await this.settle();
            return condition();
        }, { timeout: 5_000, interval: 5 });
    }

    /** Delivers what is under way without a wait. */
    async settle(): Promise<void> {
        await Promise.all([this.first.link.timers.advance(0), this.second.link.timers.advance(0)]);
        await this.cluster.sockets.settle();
    }

    advance(byMs: number): Promise<void> {
        return advance(this.cluster, byMs);
    }
}

export async function startRoomViewProcesses(room: RoomViewingFixture): Promise<RoomViewProcesses> {
    return new RoomViewProcesses(room, await startPair());
}
