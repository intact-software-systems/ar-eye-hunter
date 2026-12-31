import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import type { RallarTimingSink } from '../observability/timing.ts';
import type { ReplicaLinkService } from '../replica-link/replica-link-service.ts';
import { DirectMessageDelivery } from './direct-message-delivery.ts';
import { isRtcSignalingMessage } from './is-rtc-signaling-message.ts';
import { resolveRtcSignalRecipients } from './resolve-rtc-signal-recipients.ts';
import { RtcSignalTimingObserver } from './rtc-signal-timing-observer.ts';

/** The deadline a browser gives a signal, which nothing makes good in time when it is lost. */
const RTC_SIGNAL_MAX_WAIT_MS = 30_000;

export interface InstallRtcSignalDeliveryInput
    extends Pick<DirectMessageDelivery.Dependencies, 'decideDelivery' | 'roomCheck' | 'nowEpochMs'> {
    readonly service:
        & DirectMessageDelivery.Dependencies['service']
        & Pick<WsQueueBoxServerService, 'onDirectMessageDo'>;
    readonly links: Pick<ReplicaLinkService, 'sendDirectMessage' | 'onDirectMessageDo'>;
    /** The turns of each sender and recipient; see `toRtcSignalPairKey`. */
    readonly turns: KeyedSerialRuns<string>;
    /** Receives one row for each signal, named for where it went. */
    readonly timing: RallarTimingSink | undefined;
    /** Names this process in those rows. */
    readonly ownStreamId: string;
}

/**
 * Gives the RTC signals of this process's clients, and those its links bring, to one delivery, and answers it. The
 * signals of one sender to one recipient keep their order (D1273).
 */
export function installRtcSignalDelivery(input: InstallRtcSignalDeliveryInput): DirectMessageDelivery {
    const { service, links, turns, timing, ownStreamId, nowEpochMs } = input;
    const delivery = new DirectMessageDelivery({
        kind: {
            name: 'signal',
            isTaken: (message) => isRtcSignalingMessage(message) && message.targets?.mode === 'unicast',
            maxWaitMs: RTC_SIGNAL_MAX_WAIT_MS,
            isReadFirst: true,
            resolveRecipients: resolveRtcSignalRecipients
        },
        service,
        links,
        decideDelivery: input.decideDelivery,
        roomCheck: input.roomCheck,
        turns: { runs: turns, toKey: toRtcSignalPairKey },
        nowEpochMs,
        observer: timing === undefined
            ? undefined
            : new RtcSignalTimingObserver({ timing, ownStreamId, nowEpochMs, connections: service.socket.connections })
    });
    service.onDirectMessageDo(AppTopics.rtcSignaling, {
        onMessage: async (message, scope) => {
            await delivery.accept(message, scope);
        }
    });
    links.onDirectMessageDo('signal', (signal) => void delivery.receive(signal));
    return delivery;
}

/** What a signal of one sender to one recipient waits its turn under. */
export function toRtcSignalPairKey({ id, targets }: Pick<ALMessage, 'id' | 'targets'>): string {
    return JSON.stringify([id.senderId, targets?.mode === 'unicast' ? targets.toPeerId : undefined]);
}
