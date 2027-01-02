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
import { computeRepeatWaitMs, LONGEST_REPEAT_MS } from '../show/compute-repeat-wait-ms.ts';
import { toNextShow, type ShowState } from '../show/show-state.ts';
import { SHOW_TOPIC_ID, STAGE_SCOPE, toShowChannel } from '../show/show-topic.ts';
import { receiveQuestion } from './guest-questions.ts';
import type { HostedShow } from './hosted-show.ts';
import { isInvitationDue } from './is-invitation-due.ts';
import { receiveVote } from './poll/poll.ts';
import { resolveMissingTopicRights } from './resolve-missing-topic-rights.ts';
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

export namespace HostStage {
    export interface State {
        readonly roomId: string;
        readonly hosted: HostedShow;
        readonly connection: StageConnection.State;
        /** The names of the guests and the big screen in the room; undefined while this page cannot know them. */
        readonly present: readonly string[] | undefined;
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
 * The host's running show: it gives each newcomer the right to follow, keeps the invitation fresh, and sends the whole
 * state at once after a change and after an arrival, and then again at growing waits.
 */
export class HostStage {
    private readonly rallar: RallarFacade;
    private readonly hostPrincipalId: string;
    private readonly roomRef: GroupRef;
    private readonly channel: RallarTypedMessageChannel<ShowState>;
    private readonly guestMessages: RallarTypedMessageChannel<ApiJsonObject>;
    private readonly connection: StageConnection;
    private readonly timers = createDefaultTimers();
    private readonly upkeep: ThrottledFlush;
    private readonly subscriptions = new SubscriptionScope();
    private readonly lifetime = new AbortController();
    private readonly changes = new SynchronousNotifications<void>((error) => console.error('Stage view failed', error));
    private current: SavedShow;
    private stored: SavedShow;
    private knownPresences: ReadonlySet<string> = new Set();
    private sentCount = 0;
    private nextSendAtMs = 0;
    private cancelWake = (): void => {};
    private isBehind = false;
    private isOver = false;
    private state: HostStage.State;

    constructor({ rallar, hostPrincipalId, saved }: HostStage.Input) {
        this.rallar = rallar;
        this.hostPrincipalId = hostPrincipalId;
        this.roomRef = { ...STAGE_SCOPE, groupId: saved.roomId };
        this.current = saved;
        this.stored = saved;
        this.channel = rallar.messages.room<ShowState>(toShowChannel(this.roomRef));
        this.guestMessages = rallar.messages.room<ApiJsonObject>(toGuestMessageChannel(this.roomRef));
        this.upkeep = new ThrottledFlush(
            { timers: this.timers, write: () => this.keepUp() },
            { minIntervalMs: SHORTEST_SEND_INTERVAL_MS, firstMarkDelayMs: 0 }
        );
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
            .add(this.guestMessages.onWs((payload, message) => this.receive(payload, message)))
            .add(this.rallar.rooms.onChange(() => {
                void this.upkeep.mark();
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
        if (this.current.show.phase === 'ended' || this.connection.getState().kind !== 'here') {
            return;
        }
        const message = decodeGuestMessage(payload);
        const messageRoom = readALTargetGroupRef(raw);
        const guest = resolveGuestSender(this.readRoom(), senderId);
        if (!message || !guest || !messageRoom || !isSameGroupRef(messageRoom, this.roomRef)) {
            return;
        }
        this.update((hosted) =>
            message.kind === 'vote'
                ? receiveVote(hosted, guest.principalId, message)
                : receiveQuestion(hosted, guest, message)
        );
    }

    private sendSoon(): void {
        this.sentCount = 0;
        this.nextSendAtMs = 0;
        void this.upkeep.mark();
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
        this.publishState();
    }

    /** One run at a time. A failed run is tried again at the next wake, which comes within 15 seconds. */
    private async keepUp(): Promise<void> {
        const { signal } = this.lifetime;
        if (this.isOver || signal.aborted) {
            return;
        }
        // Set before anything can fail; serving the room moves it to the next send.
        this.wakeAfter(LONGEST_REPEAT_MS);
        try {
            await this.saveShow();
            signal.throwIfAborted();
            const room = this.readRoom();
            if (room !== undefined && this.connection.getState().kind === 'here') {
                await this.serveRoom(room);
            }
            this.isBehind = false;
        }
        catch (error) {
            if (signal.aborted) {
                return;
            }
            this.isBehind = true;
            console.warn('The show is behind:', toError(error).message);
        }
        this.publishState();
    }

    private wakeAfter(delayMs: number): void {
        this.cancelWake();
        this.cancelWake = this.timers.schedule(() => void this.upkeep.mark(), delayMs);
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
        if (isSendDue && this.rallar.rooms.session(this.roomRef).topicRole(SHOW_TOPIC_ID) === 'publisher') {
            await this.send();
            this.lifetime.signal.throwIfAborted();
        }
        if (!this.isOver) {
            // A member who cannot be served must hold up neither the others nor the invitation.
            await settleAll([this.giveMissingRights(room), this.renewInvitation(room)]);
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

    private async giveMissingRights(room: GroupSnapshot): Promise<void> {
        const missing = resolveMissingTopicRights(room);
        await settleAll(
            missing.map(({ principalId, rights }) =>
                this.rallar.rooms.grantTopic({ room: this.roomRef, principalId }, SHOW_TOPIC_ID, rights)
            )
        );
        if (missing.length > 0) {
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

    private readRoom(): GroupSnapshot | undefined {
        return this.rallar.rooms.session(this.roomRef).snapshot();
    }

    private publishState(): void {
        this.state = this.toState();
        this.changes.publishLatest(undefined);
    }

    private toState(): HostStage.State {
        const connection = this.connection.getState();
        const room = connection.kind === 'here' ? this.readRoom() : undefined;
        return {
            roomId: this.current.roomId,
            hosted: this.current,
            connection,
            present: room && toPresentNames(room, this.hostPrincipalId),
            isBehind: this.isBehind,
            isOver: this.isOver
        };
    }
}

function toPresentNames(room: GroupSnapshot, hostPrincipalId: string): readonly string[] {
    const present = new Set(
        room.activeSessions.filter(({ status }) => status === 'active').map(({ principalId }) => principalId)
    );
    return room.members
        .filter(({ principalId }) => principalId !== hostPrincipalId && present.has(principalId))
        .map(toGuestName)
        .sort((one, other) => one.localeCompare(other));
}
