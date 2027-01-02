import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeRoomMoveListChange,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import { toRoomMoveList } from '@shared/api/room-move-lists/room-move-list-record.ts';
import { ROOM_MOVE_LIST_LIMITS, type RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { notifyListener } from '../../../messages/rallar-listener-delivery.ts';
import type { GroupSnapshot } from '../../room-group-state-translation.ts';
import type { RoomMoveListPlace } from '../room-move-list-place.ts';
import { handOverRoomMoveList } from './hand-over-room-move-list.ts';
import { RoomMoveListCopy } from './room-move-list-copy.ts';
import { RoomMoveListDirector } from './room-move-list-director.ts';
import type { RoomMoveListFrame } from './room-move-list-frame.ts';
import { RoomMoveListHost } from './room-move-list-host.ts';
import { toRoomMoveListRoute, type RoomMoveListLink } from './room-move-list-link.ts';
import { RoomMoveListPeer } from './room-move-list-peer.ts';
import { RoomMoveListRequests } from './room-move-list-requests.ts';
import { RoomMoveListTabStorage } from './room-move-list-tab-storage.ts';
import {
    NO_HOSTED_ROOM_MOVE_LIST_DELIVERY,
    toHostedRoomMoveListDelivery,
    toRoomMoves,
    type HostedRoomMoveListDelivery
} from './to-hosted-room-move-list-update.ts';

/** After this many sends of one change the host may be gone, so the room is read from the server. */
const ATTEMPTS_BEFORE_CHECK = 3;

export namespace HostedRoomMoveList {
    export interface RoomEvents {
        readonly roomChanged: () => void;
        readonly connectionLost: () => void;
        readonly connectionReturned: () => void;
        /** The person came back to the page, which may have stood still. */
        readonly pageActivated: () => void;
        readonly sessionChanged: () => void;
    }

    export interface Dependencies
        extends Omit<RoomMoveListDirector.Dependencies, 'self' | 'changed' | 'readSnapshot' | 'nowEpochMs'> {
        readonly room: GroupRef;
        readonly timers: Timers;
        readonly link: Pick<RoomMoveListLink, 'send' | 'listen'>;
        readonly storage: RoomMoveListTabStorage.Port;
        readonly session: () => AuthSession | undefined;
        readonly readSnapshot: () => GroupSnapshot | undefined;
        readonly nowEpochMs: () => number | undefined;
        readonly subscribe: (events: RoomEvents) => () => void;
    }
}

type Role =
    | { readonly kind: 'host'; readonly epoch: number; readonly sessionId: string; readonly host: RoomMoveListHost; }
    | { readonly kind: 'peer'; readonly epoch: number; readonly sessionId: string; readonly peer: RoomMoveListPeer; };

/** One session's part in a list that a browser runs: as its host, or as a peer of the host. */
interface Participation {
    readonly self: RoomMoveListDirector.Seat;
    readonly copy: RoomMoveListCopy;
    readonly director: RoomMoveListDirector;
    readonly stop: () => void;
}

interface Watcher {
    readonly listener: (update: RoomMoveListPlace.Update) => void;
    delivery: HostedRoomMoveListDelivery;
}

/** A move list that runs in the browser of the room's appointed director. Rallar Server sees none of its moves. */
export class HostedRoomMoveList implements RoomMoveListPlace {
    private readonly dependencies: HostedRoomMoveList.Dependencies;
    private readonly requests: RoomMoveListRequests;
    private readonly watchers = new Set<Watcher>();
    private participation: Participation | null = null;
    private role: Role | null = null;
    private isClosed = false;

    constructor(dependencies: HostedRoomMoveList.Dependencies) {
        this.dependencies = dependencies;
        this.requests = new RoomMoveListRequests(dependencies.timers);
    }

    change(
        { change, requestId, signal }: RoomMoveListPlace.ChangeInput
    ): Promise<RoomMoveListChange.Outcome | RoomMoveListPlace.Unanswered> {
        this.participate();
        const request = {
            requestId: assertApiMutationRequestId(requestId),
            change: decodeRoomMoveListChange(structuredClone(change))
        };
        return this.requests.run({ ...request, signal, attempt: (attempt) => this.sendChange(request, attempt) });
    }

    /** Reads this browser's copy. It sends nothing. */
    async read(fromNumber: number): Promise<RoomMoveList.Read> {
        const { log } = this.participate().copy;
        const moves = toRoomMoves(log?.entries ?? []).slice(
            fromNumber - 1,
            fromNumber - 1 + ROOM_MOVE_LIST_LIMITS.readMoves
        );
        return { list: log && toRoomMoveList(log.list), moves };
    }

    readShare(): Promise<never> {
        return Promise.reject(new Error('A room move list in a browser deals no values.'));
    }

    watch(listener: (update: RoomMoveListPlace.Update) => void, signal: AbortSignal | undefined): () => void {
        signal?.throwIfAborted();
        this.participate();
        const watcher: Watcher = { listener, delivery: NO_HOSTED_ROOM_MOVE_LIST_DELIVERY };
        const stop = (): void => {
            this.watchers.delete(watcher);
            signal?.removeEventListener('abort', stop);
        };
        signal?.addEventListener('abort', stop, { once: true });
        this.watchers.add(watcher);
        this.deliver(watcher);
        return stop;
    }

    async handOver({ principalId, signal }: RoomMoveListPlace.HandOverInput): Promise<RoomMoveListPlace.HandOver> {
        signal?.throwIfAborted();
        const { self, director } = this.participate();
        const snapshot = this.dependencies.readSnapshot();
        const nowEpochMs = this.dependencies.nowEpochMs();
        if (this.role?.kind !== 'host' || !this.role.host.isServing || !snapshot || nowEpochMs === undefined) {
            return { status: 'refused', code: 'not-host' };
        }
        const { host } = this.role;
        return await handOverRoomMoveList({
            host,
            director,
            snapshot,
            nowEpochMs,
            hostPrincipalId: self.principalId,
            principalId,
            signal
        });
    }

    close(): void {
        this.isClosed = true;
        this.leave();
        this.requests.stop();
        this.watchers.clear();
    }

    private participate(): Participation {
        if (this.isClosed) {
            throw new Error('The room move list is closed.');
        }
        const session = this.dependencies.session();
        if (session === undefined) {
            throw new Error('A room move list requires an auth session.');
        }
        if (this.participation === null) {
            this.participation = this.join({ principalId: session.clientId, sessionId: session.sessionId });
            void this.participation.director.check();
        }
        return this.participation;
    }

    private join(self: RoomMoveListDirector.Seat): Participation {
        const { room, storage, link, subscribe } = this.dependencies;
        const copy = new RoomMoveListCopy(
            new RoomMoveListTabStorage(storage, room, self.principalId),
            () => this.update()
        );
        const director = new RoomMoveListDirector({
            ...this.dependencies,
            self: () => self,
            changed: () => this.reconsiderRole()
        });
        const stopListening = link.listen((frame, from) => this.receive(frame, from));
        const unsubscribe = subscribe({
            roomChanged: () => this.reconsiderRole(),
            connectionLost: () => director.distrust(),
            connectionReturned: () => void director.check(),
            pageActivated: () => this.returnToPage(),
            sessionChanged: () => this.restartForSession(self)
        });
        return {
            self,
            copy,
            director,
            stop: () => {
                stopListening();
                unsubscribe();
                director.stop();
            }
        };
    }

    private leave(): void {
        this.stopRole();
        this.participation?.stop();
        this.participation = null;
    }

    private restartForSession(self: RoomMoveListDirector.Seat): void {
        const session = this.dependencies.session();
        if (session?.sessionId === self.sessionId && session.clientId === self.principalId) {
            return;
        }
        this.leave();
        if (session !== undefined) {
            this.participate();
        }
    }

    /**
     * Takes or gives up a part when the appointment, the connection or what this browser knows of them changed. So a
     * browser whose connection comes back starts anew and asks for what it missed.
     */
    private reconsiderRole(): void {
        const { participation, role } = this;
        if (participation === null) {
            return;
        }
        const { director } = participation;
        const appointed = director.read();
        const kind = director.resolvePart();
        director.observe();
        if (role?.kind !== kind || role?.epoch !== appointed?.epoch || role?.sessionId !== appointed?.sessionId) {
            this.stopRole();
            if (kind !== null && appointed !== null) {
                this.startRole(kind, appointed, participation);
            }
        }
        else if (role?.kind === 'host') {
            role.host.observeRoom();
        }
        this.update();
    }

    private startRole(
        kind: Role['kind'],
        appointed: RoomMoveListDirector.Host,
        { self, copy, director }: Participation
    ): void {
        const { epoch, sessionId } = appointed;
        const { link, timers, readSnapshot, nowEpochMs, room } = this.dependencies;
        if (kind === 'peer') {
            const peer = new RoomMoveListPeer({
                host: appointed,
                copy,
                link,
                timers,
                unanswered: () => void director.check()
            });
            this.role = { kind, epoch, sessionId, peer };
            peer.ask();
            this.requests.attemptAll();
            return;
        }
        const host = new RoomMoveListHost({
            room,
            epoch,
            self,
            copy,
            link,
            timers,
            readSnapshot,
            nowEpochMs,
            served: () => this.requests.attemptAll(),
            changed: () => this.update()
        });
        this.role = { kind, epoch, sessionId, host };
        host.start();
    }

    private stopRole(): void {
        if (this.role?.kind === 'host') {
            this.role.host.stop();
        }
        else {
            this.role?.peer.stop();
        }
        this.role = null;
    }

    private returnToPage(): void {
        this.stopLapsedHost();
        if (this.role?.kind === 'peer') {
            this.role.peer.ask();
        }
    }

    /**
     * A page that stood still runs its timers and its news of the room late, so another player may have its place by now.
     * It hosts again only once it read the room.
     */
    private stopLapsedHost(): void {
        const director = this.participation?.director;
        if (this.role?.kind === 'host' && director?.isHostedHere() === false) {
            director.distrust();
            void director.check();
        }
    }

    private receive(frame: RoomMoveListFrame, from: RoomMoveListLink.Address): void {
        this.stopLapsedHost();
        const { role, participation } = this;
        const known = participation?.director.read()?.epoch ?? 0;
        if (frame.epoch > known) {
            void participation?.director.check();
        }
        if (role === null || frame.epoch !== role.epoch) {
            return;
        }
        try {
            if (role.kind === 'host') {
                role.host.receive(frame, from);
            }
            else if (from.sessionId === role.sessionId) {
                this.receiveAsPeer(role.peer, frame, from.route);
            }
        }
        catch (error) {
            console.warn('A room move list frame does not fit the list', error);
        }
    }

    private receiveAsPeer(peer: RoomMoveListPeer, frame: RoomMoveListFrame, route: RoomMoveListLink.Route): void {
        switch (frame.kind) {
            case 'have':
                return peer.receiveHave(frame, route);
            case 'part':
                peer.receivePart(frame, route);
                return this.update();
            case 'answer':
                return this.requests.answer(frame.requestId, frame.outcome);
            case 'change':
                return;
        }
    }

    private sendChange(request: Pick<RoomMoveListFrame.Change, 'requestId' | 'change'>, attempt: number): void {
        this.stopLapsedHost();
        const { role, participation } = this;
        if (role?.kind === 'host') {
            const answer = role.host.judgeOwn(request);
            if (answer?.isInList === false) {
                this.requests.answer(request.requestId, answer.outcome);
            }
            else if (answer?.isPublished === false && attempt === 1) {
                role.host.followers.resendNow();
            }
            return this.settleAccepted();
        }
        if (attempt >= ATTEMPTS_BEFORE_CHECK) {
            void participation?.director.check();
        }
        role?.peer.send({ kind: 'change', epoch: role.epoch, ...request }, toRoomMoveListRoute(attempt));
    }

    private update(): void {
        this.settleAccepted();
        this.watchers.forEach((watcher) => this.deliver(watcher));
    }

    /** A change is answered once its list is in this browser's copy and in one more, so no single browser can lose it. */
    private settleAccepted(): void {
        const { participation, role } = this;
        if (participation === null || (role?.kind === 'host' && !role.host.isHeldElsewhere())) {
            return;
        }
        this.requests.answerAccepted(participation.copy.log, participation.self.principalId, this.isCurrent());
    }

    /** Whether a present host confirmed that this browser's copy is the room's list. */
    private isCurrent(): boolean {
        const { role, participation } = this;
        const isConfirmed = role?.kind === 'host' ? role.host.isServing : role?.peer.isCurrent === true;
        return isConfirmed && participation?.director.read()?.returnsByEpochMs === null;
    }

    private deliver(watcher: Watcher): void {
        const { participation } = this;
        const next = toHostedRoomMoveListDelivery(watcher.delivery, {
            log: participation?.copy.log ?? null,
            lost: participation?.copy.lost ?? [],
            isCurrent: this.isCurrent(),
            hostReturnsByEpochMs: participation?.director.read()?.returnsByEpochMs ?? null,
            error: participation?.director.error ?? null
        });
        if (next !== watcher.delivery) {
            watcher.delivery = next;
            notifyListener(watcher.listener, next.update!);
        }
    }
}
