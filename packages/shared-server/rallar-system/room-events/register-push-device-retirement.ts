import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { RallarServerAppInbox } from '../../rallar-server/rallar-server-app-inbox.ts';
import { decodeJsonWireValue, type JsonWireValue } from '../protocol/json-wire-identity.ts';
import {
    writeGuardedViewPublication,
    type GuardedViewPublication
} from '../websocket/outbox/guarded-view-publication.ts';

export interface PushDeviceRetirement<Alert> {
    readonly appInbox: RallarServerAppInbox;
    readonly type: RallarServerAppInbox.Registration<Alert, Alert>['type'];
    readonly route: RallarServerAppInbox.Registration<Alert, Alert>['toBinding'];
    readonly decode: (value: JsonWireValue) => Alert;
    /** Reads the consent this alert was sent for and computes its removal; null when it is gone or was replaced. */
    readonly prepare: (alert: Alert, traceId: string) => Promise<GuardedViewPublication | null>;
}

/** A provider's terminal answer retires, through AppInbox, only the exact consent that the alert was sent for. */
export function registerPushDeviceRetirement<Alert>(
    { appInbox, type, route, decode, prepare }: PushDeviceRetirement<Alert>
): (alert: Alert, traceId: string) => Promise<void> {
    const encode = (alert: Alert) => decodeJsonWireValue(alert, 'Push device retirement');
    const retirement = appInbox.register<Alert, Alert>({
        type,
        decodeEnvelope: ({ data }) => decode(data),
        encodeEnvelope: (alert) => ({ data: encode(alert) }),
        toBinding: route,
        toLogicalCommand: encode,
        materialize: (alert) => alert,
        encodeResult: encode,
        decodeResult: (value, alert) => {
            const result = decode(value);
            if (!jsonEquals(result, alert)) {
                throw new TypeError('Push device retirement differs from its receipt');
            }
            return result;
        },
        writeQueuedCommand: async (alert, context) => {
            const publication = await prepare(alert, context.message.id.traceId);
            return await appInbox.commit(
                context,
                alert,
                (transaction) => writeGuardedViewPublication(transaction, publication)
            );
        }
    });
    return async (alert, traceId) => {
        const admitted = await retirement.enqueue({ command: alert, traceId });
        if (admitted.left) {
            throw new Error(admitted.left.message);
        }
    };
}
