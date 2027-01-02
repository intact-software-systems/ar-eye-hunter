import { isApiAnswer } from '@shared-web/browser/api/read-api-view.ts';
import type { RallarFacade, RallarMessage, RallarTypedMessageChannel } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { settleAll } from '@shared/resilience/settle-all.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { ThrottledFlush } from '@shared/resilience/timing/throttled-flush.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { decodeGuestMessage, toGuestMessageChannel } from '../audience/guest-message.ts';
import { resolveGuestSender, toGuestName } from '../audience/resolve-guest-sender.ts';
import { enterStage } from '../connection/enter-stage.ts';
import { StageConnection } from '../connection/stage-connection.ts';
import { acceptsGuestLine } from '../show/accepts-show.ts';
import { computeRepeatWaitMs, LONGEST_REPEAT_MS } from '../show/compute-repeat-wait-ms.ts';
import { decodeGuestLine } from '../show/guest-line.ts';
import { toNextShow, type ShowState } from '../show/show-state.ts';
import { ShowSubscription } from '../show/show-subscription.ts';
import { resolveShowRights, SHOW_TOPIC_ID, STAGE_SCOPE, toShowChannel } from '../show/show-topic.ts';
import { receiveQuestion } from './guest-questions.ts';
import { receiveLine } from './guest-turn.ts';
import type { HostedShow, PresentGuest } from './hosted-show.ts';
import { isInvitationDue } from './is-invitation-due.ts';
import { receiveVote } from './poll/poll.ts';
import { resolveTopicRightChanges } from './resolve-topic-right-changes.ts';
import {
    readSavedShow,
    removeSavedShow,
    writeSavedShow,
    type SavedShow
} from './saved-show.ts';
import { issueStageInvitation } from './stage-invitation.ts';

/** How long the end waits for its receipts before the room closes. */
const LAST_MESSAGE_WAIT_MS = 3_000;
/** Everyone can vote in the same second, and one message then tells it of all. */
const SHORTEST_SEND_INTERVAL_MS = 250;

/** A request without an answer holds up the next change of rights no longer than this. */
const RIGHT_CHANGE_TIMEOUT_MS = 5_000;

export namespace HostStage {
    export interface State {
        readonly roomId: string;
        readonly hosted: HostedShow;
        readonly connection: StageConnection.State;
        /** The guests and the big screen in the room, by name; undefined while this page cannot know them. */
        readonly present: readonly PresentGuest[] | undefined;
        /** The last work on the room failed; the page tries again by itself. */
        readonly isBehind: boolean;
        readonly isOver: boolean;
    }

    export interface Input {
        readonly rallar: RallarFacade;
        readonly hostPrincipalId: string;
        readonly saved: SavedShow;
    }
}

/**
 * The host's running show: it keeps everyone's rights as the show needs them and the invitation fresh, and sends the
 * whole state at once after a change and after an arrival, and then again at growing waits.
 */
export class HostStage {
    private readonly rallar: RallarFacade;
    private readonly hostPrincipalId: string;
    private readonly roomRef: GroupRef;
    private readonly channel: RallarTypedMessageChannel<ShowState>;
    private readonly hearing: ShowSubscription;
    private readonly guestMessages: RallarTypedMessageChannel<ApiJsonObject>;
    private readonly connection: StageConnection;
    private readonly timers = createDefaultTimers();
    private readonly sending: ThrottledFlush;
    /** Apart from the sending, so that a request without an answer never holds the show up. */
    private readonly roomUpkeep: ThrottledFlush;
    private readonly subscriptions = new SubscriptionScope();
    private readonly lifetime = new AbortController();
    private readonly changes = new SynchronousNotifications<void>((error) => console.error('Stage view failed', error));
    private current: SavedShow;
    private stored: SavedShow;
    private knownPresences: ReadonlySet<string> = new Set();
    private sentCount = 0;
    private nextSendAtMs = 0;
    private cancelWake = (): void => {};
    private isSendingBehind = false;
    private isRoomBehind = false;
    private isOver = false;
    private state: HostStage.State;

    constructor({ rallar, hostPrincipalId, saved }: HostStage.Input) {
        this.rallar = rallar;
        this.hostPrincipalId = hostPrincipalId;
        this.roomRef = { ...STAGE_SCOPE, groupId: saved.roomId };
        this.current = saved;
        this.stored = saved;
        this.channel = rallar.messages.room<ShowState>(toShowChannel(this.roomRef));
        this.hearing = new ShowSubscription(
            rallar.messages.room<ApiJsonObject>(toShowChannel(this.roomRef)),
            (payload, message) => this.receiveGuestLine(payload, message)
        );
        this.guestMessages = rallar.messages.room<ApiJsonObject>(toGuestMessageChannel(this.roomRef));
        const pace = { minIntervalMs: SHORTEST_SEND_INTERVAL_MS, firstMarkDelayMs: 0 };
        this.sending = new ThrottledFlush({ timers: this.timers, write: () => this.sendShow() }, pace);
        this.roomUpkeep = new ThrottledFlush({ timers: this.timers, write: () => this.keepRoom() }, pace);
        this.connection = new StageConnection({
            ws: rallar.ws,
            enterRoom: (signal) => this.enterRoom(signal),
            changed: () => this.followConnection()
        });
        this.state = this.toState();
    }

    start(): void {
        this.subscriptions
            .add(() => this.connection.stop())
            .add(() => this.cancelWake())
            .add(() => this.hearing.stop())
            .add(this.guestMessages.onWs((payload, message) => this.receive(payload, message)))
            .add(this.rallar.rooms.onChange(() => {
                this.hear();
                void this.sending.mark();
                this.publishState();
            }, { emitCurrent: false }));
        this.connection.enter();
    }

    /** For good: work that is under way ends at its next step. */
    stop(): void {
        this.lifetime.abort();
        this.subscriptions.unsubscribe();
        this.changes.clear();
    }

    readonly onChange = (listener: () => void): () => void => this.changes.subscribe(listener).unsubscribe;
    readonly getState = (): HostStage.State => this.state;

    /** One step of the show, by the host or a guest. The whole result goes out. */
    update(change: (hosted: HostedShow) => HostedShow): void {
        const next = change(this.current);
        this.change(next === this.current ? this.current : { ...this.current, ...next });
    }

    end(): void {
        this.update((hosted) => ({ ...hosted, show: toNextShow(hosted.show, { phase: 'ended' }) }));
    }

    reconnect(): void {
        this.connection.enter();
    }

    private change(next: SavedShow): void {
        this.current = next;
        this.sendSoon();
        this.publishState();
    }

    /**
     * Listens on the server's connection alone. A phone repeats a message until the show says that the host has it, so
     * the show also goes out again for one that changes nothing. Before this page is in the room, another tab can still
     * have the newer show.
     */
    private receive(payload: ApiJsonObject, { senderId, raw }: RallarMessage<ApiJsonObject>): void {
        if (this.current.show.phase === 'ended') {
            return;
        }
        const message = decodeGuestMessage(payload);
        const messageRoom = readALTargetGroupRef(raw);
        const guest = resolveGuestSender(this.readOwnRoom(), senderId);
        if (!message || !guest || !messageRoom || !isSameGroupRef(messageRoom, this.roomRef)) {
            return;
        }
        this.update((hosted) =>
            message.kind === 'vote'
                ? receiveVote(hosted, guest.principalId, message)
                : receiveQuestion(hosted, guest, message)
        );
    }

    /** From the guest on stage, over the same topic as the show. Everyone else gets it at the same time. */
    private receiveGuestLine(payload: ApiJsonObject, { senderId, raw }: RallarMessage<ApiJsonObject>): void {
        const received = decodeGuestLine(payload);
        const room = this.readOwnRoom();
        if (!received || !room) {
            return;
        }
        const arrival = { shown: this.current.show, received, senderId, messageRoom: readALTargetGroupRef(raw) };
        if (acceptsGuestLine(arrival, room)) {
            this.update((hosted) => receiveLine(hosted, received));
        }
    }

    private sendSoon(): void {
        this.sentCount = 0;
        this.nextSendAtMs = 0;
        void this.sending.mark();
    }

    /** Another tab of this browser can have gone on with the show, or ended it, while this one was replaced. */
    private async enterRoom(signal: AbortSignal): Promise<void> {
        const saved = await readSavedShow(this.hostPrincipalId);
        if (saved?.roomId !== this.current.roomId) {
            await this.close();
            return;
        }
        await enterStage(this.rallar, this.roomRef, signal);
        // Until this page was in the room, the tab before it could still confirm votes and questions.
        const latest = await readSavedShow(this.hostPrincipalId);
        signal.throwIfAborted();
        if (latest?.roomId === this.current.roomId && latest.show.revision > this.current.show.revision) {
            this.current = latest;
            this.stored = latest;
        }
    }

    private followConnection(): void {
        const connection = this.connection.getState();
        if (connection.kind === 'here') {
            this.sendSoon();
        }
        // The room closes for good only after the end, or after a day without anybody in it.
        if (connection.kind === 'lost' && isApiAnswer(connection.error, [403, 404])) {
            void this.close();
        }
        this.hear();
        this.publishState();
    }

    private hear(): void {
        if (this.connection.getState().kind === 'here') {
            this.hearing.follow(this.rallar.rooms.session(this.roomRef));
        }
    }

    /** One run at a time. A failed run is tried again at the next wake, which comes within 15 seconds. */
    private async sendShow(): Promise<void> {
        if (this.isOver || this.lifetime.signal.aborted) {
            return;
        }
        // Set before anything can fail; serving the room moves it to the next send.
        this.wakeAfter(LONGEST_REPEAT_MS);
        this.isSendingBehind = await this.isBehindAfter(async () => {
            await this.saveShow();
            this.lifetime.signal.throwIfAborted();
            const room = this.readOwnRoom();
            if (room) {
                await this.serveRoom(room);
            }
        });
        this.publishState();
        void this.roomUpkeep.mark();
    }

    /** After each run of the sending, so that it is tried again as often. */
    private async keepRoom(): Promise<void> {
        const room = this.readOwnRoom();
        const isEnding = this.current.show.phase === 'ended';
        if (isEnding || this.lifetime.signal.aborted || room?.group.status !== 'active') {
            return;
        }
        // A member who cannot be served must hold up neither the others nor the invitation.
        this.isRoomBehind = await this.isBehindAfter(async () => {
            await settleAll([this.correctRights(room), this.renewInvitation(room)]);
        });
        this.publishState();
    }

    private async isBehindAfter(work: () => Promise<void>): Promise<boolean> {
        try {
            await work();
            return false;
        }
        catch (error) {
            if (!this.lifetime.signal.aborted) {
                console.warn('The show is behind:', toError(error).message);
            }
            return true;
        }
    }

    private wakeAfter(delayMs: number): void {
        this.cancelWake();
        this.cancelWake = this.timers.schedule(() => void this.sending.mark(), delayMs);
    }

    private async serveRoom(room: GroupSnapshot): Promise<void> {
        if (room.group.status !== 'active') {
            await this.close();
            return;
        }
        this.noticeArrivals(room);
        const isSendDue = this.timers.nowMs() >= this.nextSendAtMs;
        if (isSendDue) {
            this.sentCount += 1;
            this.nextSendAtMs = this.timers.nowMs() + computeRepeatWaitMs(this.sentCount);
        }
        this.wakeAfter(this.nextSendAtMs - this.timers.nowMs());
        if (isSendDue && resolveShowRights(this.rallar.rooms.session(this.roomRef)).publish) {
            await this.send();
        }
    }

    private async send(): Promise<void> {
        const { show } = this.stored;
        const sent = await this.channel.send(show, { strategy: 'rtc-with-ws-fallback' });
        if (show.phase === 'ended') {
            await sent.wait({ timeoutMs: LAST_MESSAGE_WAIT_MS });
            this.lifetime.signal.throwIfAborted();
            await this.rallar.rooms.archive(this.roomRef);
            await this.close();
            await this.rallar.disconnect();
        }
    }

    /** A change that fails is found again in the next run, also by a page that has reloaded meanwhile. */
    private async correctRights(room: GroupSnapshot): Promise<void> {
        const { rooms } = this.rallar;
        const changes = resolveTopicRightChanges(room, this.current.show.scene);
        await settleAll(
            changes.map(({ kind, principalId, rights }) => {
                const member = { room: this.roomRef, principalId, options: { timeoutMs: RIGHT_CHANGE_TIMEOUT_MS } };
                return kind === 'grant'
                    ? rooms.grantTopic(member, SHOW_TOPIC_ID, rights)
                    : rooms.revokeTopic(member, SHOW_TOPIC_ID, rights);
            })
        );
        if (changes.length > 0) {
            this.sendSoon();
        }
    }

    /** Before anything is sent, so that a reload never uses a revision for a second time. */
    private async saveShow(): Promise<void> {
        const saving = this.current;
        if (this.stored !== saving) {
            await writeSavedShow(this.hostPrincipalId, saving);
            this.stored = saving;
        }
    }

    private noticeArrivals(room: GroupSnapshot): void {
        const presences = new Set(
            room.activeSessions
                .filter(({ status, principalId }) => status === 'active' && principalId !== this.hostPrincipalId)
                .map(({ generationId }) => generationId)
        );
        if ([...presences].some((presence) => !this.knownPresences.has(presence))) {
            this.sentCount = 0;
            this.nextSendAtMs = 0;
        }
        this.knownPresences = presences;
    }

    private async renewInvitation(room: GroupSnapshot): Promise<void> {
        const due = isInvitationDue({
            invitation: this.current.invitation,
            roomVerifier: room.group.guestInvitation?.verifier,
            nowEpochMs: Date.now()
        });
        if (due) {
            const invitation = await issueStageInvitation(this.rallar.rooms, this.roomRef);
            const show = toNextShow(this.current.show, { invitationSecret: invitation.secret });
            this.change({ ...this.current, show, invitation });
        }
    }

    /** A copy that cannot be removed does no harm: the next page that opens it finds the room closed. */
    private async close(): Promise<void> {
        this.isOver = true;
        this.publishState();
        try {
            await removeSavedShow(this.hostPrincipalId, this.current.roomId);
        }
        catch (error) {
            console.warn('The copy of the closed show stays:', toError(error).message);
        }
    }

    /** The room, once this page is in it. */
    private readOwnRoom(): GroupSnapshot | undefined {
        return this.connection.getState().kind === 'here'
            ? this.rallar.rooms.session(this.roomRef).snapshot()
            : undefined;
    }

    private publishState(): void {
        this.state = this.toState();
        this.changes.publishLatest(undefined);
    }

    private toState(): HostStage.State {
        const connection = this.connection.getState();
        const room = this.readOwnRoom();
        return {
            roomId: this.current.roomId,
            hosted: this.current,
            connection,
            present: room && toPresentGuests(room, this.hostPrincipalId),
            isBehind: this.isSendingBehind || this.isRoomBehind,
            isOver: this.isOver
        };
    }
}

function toPresentGuests(room: GroupSnapshot, hostPrincipalId: string): readonly PresentGuest[] {
    const present = new Set(
        room.activeSessions.filter(({ status }) => status === 'active').map(({ principalId }) => principalId)
    );
    return room.members
        .filter(({ principalId }) => principalId !== hostPrincipalId && present.has(principalId))
        .map((member) => ({ principalId: member.principalId, name: toGuestName(member) }))
        .sort((one, other) => one.name.localeCompare(other.name));
}
