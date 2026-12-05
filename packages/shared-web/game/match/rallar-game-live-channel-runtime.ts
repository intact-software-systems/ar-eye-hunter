import type {
    RallarMessage,
    RallarTypedMessageChannel
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    AL_DELIVERY_ADMITTED_STATES,
    type ALDeliveryLifecycle,
    type ALDeliveryState
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { isRallarGameEnvelope, type RallarGameEnvelope } from '../envelopes.ts';
import type { RallarGameSendResult } from '../transport/rallar-game-send-result.ts';
import type { RallarGameMatchConfig, RallarGameTypeIds } from './rallar-game-match-contracts.ts';
import type { RallarGameMatchRoutingRuntime } from './rallar-game-match-routing-runtime.ts';
import type { RallarGameMatchStatusRuntime } from './rallar-game-match-status-runtime.ts';

/** A match's live values are one stream, so the publication stage keeps only the newest of them. */
const RALLAR_GAME_LIVE_RESOURCE_ID = 'rallar-game-live';

/** A live value staged, replaced on the stage by a newer one, or already admitted is on its way. */
const RALLAR_GAME_LIVE_SENT_STATES: readonly ALDeliveryState[] = [
    'staged',
    'superseded',
    'accepted',
    'queued',
    'transport-accepted',
    'acknowledged'
];

export namespace RallarGameLiveChannelRuntime {
    export interface Input<TInput, TIntent, TSnapshot, TEvent, TPresence, TLive> {
        readonly config: RallarGameMatchConfig<TInput, TIntent, TSnapshot, TEvent, TPresence, TLive>;
        readonly typeIds: RallarGameTypeIds;
        readonly status: RallarGameMatchStatusRuntime;
        readonly routing: RallarGameMatchRoutingRuntime<TInput, TIntent, TSnapshot, TEvent, TPresence>;
        readRoomTarget(): RallarGameMatchStatusRuntime.RoomTarget;
    }
}

/** Owns the match's live channel: opened per start, the fresh director's values out, and its values in. */
export class RallarGameLiveChannelRuntime<TInput, TIntent, TSnapshot, TEvent, TPresence, TLive> {
    private readonly input: RallarGameLiveChannelRuntime.Input<TInput, TIntent, TSnapshot, TEvent, TPresence, TLive>;
    private channel: RallarTypedMessageChannel<RallarGameEnvelope<TLive>> | undefined;
    private unsubscribes: readonly RallarUnsubscribe[] = [];

    constructor(input: RallarGameLiveChannelRuntime.Input<TInput, TIntent, TSnapshot, TEvent, TPresence, TLive>) {
        this.input = input;
    }

    start(): void {
        const { config, typeIds } = this.input;
        if (config.livePublication === undefined) {
            return;
        }

        const channel = config.rallar.messages.room<RallarGameEnvelope<TLive>>({
            topicId: config.topicId,
            typeId: typeIds.live,
            purpose: 'live',
            access: 'members',
            publication: config.livePublication
        });
        this.channel = channel;
        this.unsubscribes = [
            channel.onRtc(async (envelope, message) => await this.receive(envelope, message)),
            channel.onWs(async (envelope, message) => await this.receive(envelope, message))
        ];
    }

    stop(): void {
        for (const unsubscribe of this.unsubscribes) {
            unsubscribe();
        }
        this.unsubscribes = [];
        this.channel = undefined;
    }

    /**
     * Declares no order: a value is latest-wins on its stream, and a receiver's sequence check drops an older one.
     * `sent` carries no transport, because the stage holds a live value before any carrier is chosen.
     */
    async publish(value: TLive): Promise<RallarGameSendResult> {
        if (this.input.status.isStopped) {
            return { status: 'stopped', reason: 'Rallar Game match is stopped.' };
        }
        if (this.input.config.livePublication === undefined) {
            return { status: 'skipped', reason: 'This match declares no live channel.' };
        }

        const director = this.input.status.readFreshDirectorStatus();
        if (!director) {
            return { status: 'no-director', reason: 'No fresh director is available.' };
        }
        if (!director.isDirector) {
            return { status: 'not-director', reason: 'Only the fresh local director can publish live values.' };
        }
        const channel = this.channel;
        if (channel === undefined) {
            return { status: 'not-ready', reason: 'The live channel opens when the match starts.' };
        }

        const envelope = this.input.routing.createEnvelope('live', value, {
            directorEpoch: director.appointment.epoch
        });
        const handle = await channel.send(envelope, {
            roomRef: envelope.roomRef,
            resourceId: RALLAR_GAME_LIVE_RESOURCE_ID,
            strategy: 'rtc-with-ws-fallback'
        });
        const { lifecycle } = await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES });
        return toLiveSendResult(lifecycle);
    }

    private async receive(
        envelope: RallarGameEnvelope<TLive>,
        message: RallarMessage<RallarGameEnvelope<TLive>>
    ): Promise<void> {
        if (
            this.input.status.isStopped ||
            !this.isMatchRoomTarget(message.raw) ||
            !isRallarGameEnvelope(envelope, this.input.config.protocol) ||
            envelope.senderId !== message.senderId ||
            this.input.status.readFreshDirectorStatus() === undefined ||
            !this.input.routing.acceptEnvelope(envelope, 'live', { requireFreshDirectorSender: true })
        ) {
            return;
        }

        await this.input.config.onLive?.(envelope);
    }

    private isMatchRoomTarget(message: ALMessage): boolean {
        const target = readALTargetGroupRef(message);
        const { roomRef } = this.input.readRoomTarget();
        return target !== undefined && roomRef !== undefined && isSameGroupRef(target, roomRef);
    }
}

function toLiveSendResult(lifecycle: ALDeliveryLifecycle): RallarGameSendResult {
    return RALLAR_GAME_LIVE_SENT_STATES.includes(lifecycle.state)
        ? { status: 'sent' }
        : { status: 'failed', reason: lifecycle.evidence.reason ?? `The live value ended ${lifecycle.state}.` };
}
