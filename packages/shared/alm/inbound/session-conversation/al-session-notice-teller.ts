import type {
    ALInboundAdmissionMutation,
    ALInboundAdmissionStore,
    ALInboundOrderingTrackRead
} from '../al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '../al-inbound-message-runtime.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '../al-inbound-runtime-diagnostics.ts';
import { toALInboundDeliveryProgressRetention } from '../prepare-al-inbound-commit-bundle.ts';
import { tellALInboundOrderingSkip } from './al-inbound-ordering-skip.ts';
import { toALSessionConversationRead, type ALSessionConversationRead } from './al-session-conversation-read.ts';
import type { ALSessionConversation, ALSessionNotice } from './al-session-conversation.ts';
import type { ALSessionLookMemory } from './al-session-look-memory.ts';
import {
    AL_SESSION_TELLING_LEASE_MS,
    toALSessionClaimedConversation,
    toALSessionToldConversation
} from './compute-al-session-telling.ts';

export namespace ALSessionNoticeTeller {
    export interface Dependencies {
        readonly admissionStore: Pick<
            ALInboundAdmissionStore,
            'orderingTrackTtlMs' | 'readOrderingTrack' | 'commitConversationStep'
        >;
        readonly clock: ALInboundMessageRuntime.Clock;
        readonly effectWorkerId: string;
        readonly onOrderingSkip?: ALInboundMessageRuntime.Dependencies['onOrderingSkip'];
        readonly diagnostics: ALInboundRuntimeDiagnosticsSink | undefined;
        readonly memory: Pick<ALSessionLookMemory, 'rememberLostCommit'>;
    }

    export interface TellInput {
        readonly track: ALInboundOrderingTrackRead;
        readonly read: ALSessionConversationRead;
        /** The notices the look may tell now, lowest first (`computeALSessionTelling`). */
        readonly notices: readonly ALSessionNotice[];
        readonly look: ALSessionLookMemory.Look;
    }
}

/**
 * Tells a session's app the notices of one conversation once, across its lanes and tabs: it claims them in the record,
 * tells them, then removes them and moves the progress past them, which lets the deliveries after them go. A removal
 * that loses leaves the claim, which this lane alone removes without telling again; a page that closes before it is
 * told again after a reload, by whichever lane looks once the claim ends.
 */
export class ALSessionNoticeTeller {
    private readonly dependencies: ALSessionNoticeTeller.Dependencies;
    /** The notices this lane told and has not yet removed, by track and first sequence. */
    private readonly told = new Set<string>();

    constructor(dependencies: ALSessionNoticeTeller.Dependencies) {
        this.dependencies = dependencies;
    }

    /** Whether it wrote: a claim or a removal that committed. */
    async tell(input: ALSessionNoticeTeller.TellInput): Promise<boolean> {
        const { read, look } = input;
        const { effectWorkerId, memory } = this.dependencies;
        const ownedUntilMs = input.notices.flatMap(({ telling }) =>
            telling !== null && telling.workerId === effectWorkerId && telling.untilMs > read.nowMs
                ? [telling.untilMs]
                : []
        );
        const owned = ownedUntilMs.length === input.notices.length;
        const claimUntilMs = owned ? Math.min(...ownedUntilMs) : read.nowMs + AL_SESSION_TELLING_LEASE_MS;
        if (!owned) {
            const claimed = toALSessionClaimedConversation(read.conversation!, input.notices, {
                workerId: effectWorkerId,
                untilMs: claimUntilMs
            });
            const status = await this.commit(input.track, [{
                kind: 'set-ordering',
                trackKey: read.trackKey,
                snapshot: claimed
            }], look);
            if (status !== 'committed') {
                memory.rememberLostCommit(read.trackKey, look, read.nowMs);
                return false;
            }
        }
        for (const notice of input.notices) {
            // A lane held past its claim, a frozen tab, leaves the notice to the lane that may have claimed it since.
            if (this.dependencies.clock.nowMs() >= claimUntilMs) {
                return !owned;
            }
            this.tellOnce(read.trackKey, read.conversation!, notice);
        }
        return await this.remove(read.trackKey, input.notices, look) || !owned;
    }

    private tellOnce(trackKey: string, conversation: ALSessionConversation, notice: ALSessionNotice): void {
        const key = `${trackKey}:${notice.fromSeq}`;
        if (this.told.has(key)) {
            return;
        }
        this.told.add(key);
        tellALInboundOrderingSkip({
            orderingKey: conversation.orderingKey,
            senderId: conversation.senderId,
            epoch: conversation.epoch,
            fromSeq: notice.fromSeq,
            throughSeq: notice.throughSeq,
            reason: notice.reason,
            carrier: notice.carrier
        }, {
            listener: this.dependencies.onOrderingSkip,
            diagnostics: this.dependencies.diagnostics,
            workerId: this.dependencies.effectWorkerId
        });
    }

    /**
     * Removes the told notices this lane still holds the claim on, from the lowest on, and moves the progress to the
     * last of them. Read again: the claim moved the record.
     */
    private async remove(
        trackKey: string,
        told: readonly ALSessionNotice[],
        look: ALSessionLookMemory.Look
    ): Promise<boolean> {
        const { admissionStore, memory, effectWorkerId } = this.dependencies;
        const nowMs = this.dependencies.clock.nowMs();
        const track = await admissionStore.readOrderingTrack({
            trackKey,
            orderingObserver: 'addressed',
            message: look.message,
            nowMs
        });
        const read = toALSessionConversationRead(trackKey, track);
        const conversation = read.conversation;
        const held =
            conversation?.notices.filter((notice, index) =>
                conversation.notices.slice(0, index + 1).every((each) =>
                    told.some((one) => one.fromSeq === each.fromSeq) && each.telling?.workerId === effectWorkerId
                )
            ) ?? [];
        const last = held.at(-1);
        if (conversation === undefined || last === undefined || track.observations.deliveryProgress === undefined) {
            this.forgetTold(trackKey, told);
            return false;
        }
        const next = toALSessionToldConversation(conversation, held, nowMs);
        const status = await this.commit(track, [
            { kind: 'set-ordering', trackKey, snapshot: next },
            toALInboundDeliveryProgressRetention({
                observed: track.observations.deliveryProgress,
                completedThrough: last.throughSeq,
                nowMs,
                orderingTrackTtlMs: admissionStore.orderingTrackTtlMs,
                slots: []
            })
        ], look);
        if (status !== 'committed') {
            memory.rememberLostCommit(trackKey, look, nowMs);
            return false;
        }
        // The store told the commit's record to the memory before it answered.
        this.forgetTold(trackKey, held);
        return true;
    }

    private forgetTold(trackKey: string, notices: readonly ALSessionNotice[]): void {
        for (const notice of notices) {
            this.told.delete(`${trackKey}:${notice.fromSeq}`);
        }
    }

    private async commit(
        track: ALInboundOrderingTrackRead,
        mutations: readonly ALInboundAdmissionMutation[],
        look: ALSessionLookMemory.Look
    ): Promise<'committed' | 'conflict' | 'expired'> {
        return await this.dependencies.admissionStore.commitConversationStep({
            admissionExpiresAtMs: null,
            senderId: look.message.senderId,
            observations: track.observations,
            mutations,
            durableEffects: []
        });
    }
}
