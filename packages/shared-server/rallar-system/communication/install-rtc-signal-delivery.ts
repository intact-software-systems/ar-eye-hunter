import { AppTopics } from '@shared/api/api-config.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import type { ReplicaLinkService } from '../replica-link/replica-link-service.ts';
import { RtcSignalDelivery } from './rtc-signal-delivery.ts';

export interface InstallRtcSignalDeliveryInput extends Omit<RtcSignalDelivery.Dependencies, 'service' | 'links'> {
    readonly service: RtcSignalDelivery.Dependencies['service'] & Pick<WsQueueBoxServerService, 'onDirectMessageDo'>;
    readonly links: Pick<ReplicaLinkService, 'sendSignal' | 'onSignalDo'>;
}

/** Gives the RTC signals of this process's clients, and those its links bring, to one delivery, and answers it. */
export function installRtcSignalDelivery(input: InstallRtcSignalDeliveryInput): RtcSignalDelivery {
    const delivery = new RtcSignalDelivery(input);
    input.service.onDirectMessageDo(AppTopics.rtcSignaling, {
        onMessage: (message, scope) => delivery.accept(message, scope)
    });
    input.links.onSignalDo((signal) => void delivery.receive(signal));
    return delivery;
}
