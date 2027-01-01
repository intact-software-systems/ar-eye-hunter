import { isALFastMessage } from '@shared/al-contracts/publication/is-al-fast-message.ts';
import { isALVolatileBestEffortPublication } from '@shared/al-contracts/publication/is-al-volatile-best-effort-publication.ts';

import type { ReplicaLinkService } from '../replica-link/replica-link-service.ts';
import { DirectMessageDelivery } from './direct-message-delivery.ts';
import { resolveFastMessageRecipients } from './resolve-fast-message-recipients.ts';

/**
 * A fast message or a live value is delivered at once or lost: it waits only while a read of its room may answer for it, which is
 * one second (D1278), and never in a line that builds up behind a slow database (D1426).
 */
const FAST_MESSAGE_MAX_WAIT_MS = 1_000;

export interface InstallFastMessageDeliveryInput
    extends Pick<DirectMessageDelivery.Dependencies, 'service' | 'decideDelivery' | 'roomCheck' | 'nowEpochMs'> {
    readonly links: Pick<ReplicaLinkService, 'sendDirectMessage' | 'onDirectMessageDo'>;
}

/**
 * The delivery of the messages applications send as fast (D1425) and of their live values (D1514). It takes those the links
 * bring at once; the router hands it those of this process's clients, once it checked them against its topics. None of
 * them waits for another.
 */
export function installFastMessageDelivery(input: InstallFastMessageDeliveryInput): DirectMessageDelivery {
    const { service, links, decideDelivery, roomCheck, nowEpochMs } = input;
    const delivery = new DirectMessageDelivery({
        kind: {
            name: 'fast',
            isTaken: (message) => isALFastMessage(message) || isALVolatileBestEffortPublication(message),
            maxWaitMs: FAST_MESSAGE_MAX_WAIT_MS,
            isReadFirst: false,
            resolveRecipients: resolveFastMessageRecipients
        },
        service,
        links,
        decideDelivery,
        roomCheck,
        turns: undefined,
        nowEpochMs,
        observer: undefined
    });
    links.onDirectMessageDo('fast', (message) => void delivery.receive(message));
    return delivery;
}
