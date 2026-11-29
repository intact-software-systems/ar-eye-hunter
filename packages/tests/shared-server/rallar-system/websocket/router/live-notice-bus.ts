import type { LiveWsNotice, LiveWsNoticeTransport } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';

/** The in-memory stand-in for `pg_notify`: every notice published, and the two ways to lose one. */
export interface LiveNoticeBus {
    readonly notices: readonly LiveWsNotice[];
    /** The next publish throws, as a failed NOTIFY does; the notice is recorded nowhere. */
    failNextPublish(): void;
    /** Until `deliverToAll`, the named instance's listener receives no notice; each is still published. */
    withholdFrom(name: string): void;
    deliverToAll(): void;
}

/** The bus, and each instance's transport on it. */
export interface LiveNoticeBusState {
    readonly bus: LiveNoticeBus;
    createTransport(name: string): LiveWsNoticeTransport;
}

/** One in-memory notice channel every instance publishes to and hears, as `pg_notify` is between api-v1 processes. */
export function createLiveNoticeBus(): LiveNoticeBusState {
    const notices: LiveWsNotice[] = [];
    const listeners = new Map<string, (notice: LiveWsNotice) => Promise<void> | void>();
    const withheld = new Set<string>();
    let failures = 0;
    const publish = async (notice: LiveWsNotice): Promise<void> => {
        if (failures > 0) {
            failures -= 1;
            throw new Error('NOTIFY failed');
        }
        notices.push(notice);
        for (const [name, listener] of listeners) {
            if (!withheld.has(name)) {
                await listener(notice);
            }
        }
    };
    const bus: LiveNoticeBus = {
        notices,
        failNextPublish: () => {
            failures += 1;
        },
        withholdFrom: (name) => {
            withheld.add(name);
        },
        deliverToAll: () => {
            withheld.clear();
        }
    };
    return {
        bus,
        createTransport: (name) => ({
            publish,
            subscribe: async (_channel, onNotice) => {
                listeners.set(name, onNotice);
            }
        })
    };
}
