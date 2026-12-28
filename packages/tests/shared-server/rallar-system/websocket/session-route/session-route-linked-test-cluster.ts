import type { ReplicaLinkReceivedNotice } from '@shared-server/rallar-system/replica-link/replica-link-frame.ts';
import { createReplicaLinkSessionRouteNoticeTransport } from '@shared-server/rallar-system/websocket/session-route/create-replica-link-session-route-notice-transport.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { settle, TestCluster, TestProcess } from './session-route-test-cluster.ts';

/** One notice on its way over the links of the process that sent it. */
export interface LinkedNotice {
    readonly from: string;
    readonly atMs: number;
    readonly notice: object;
}

/** Processes that share a database and links; the test decides which copy of each notice arrives, and when. */
export class LinkedTestCluster extends TestCluster {
    readonly #listeners = new Map<string, (received: ReplicaLinkReceivedNotice) => void>();
    /** What the links carry and no process has yet. */
    readonly overLinks: LinkedNotice[] = [];
    /** Every notice that was sent over the links. */
    readonly sentOverLinks: LinkedNotice[] = [];

    add(holderId: string): TestProcess {
        const links = createReplicaLinkSessionRouteNoticeTransport({
            sendNotice: (notice) => {
                const sent = { from: holderId, atMs: this.timers.nowMs(), notice };
                this.overLinks.push(sent);
                this.sentOverLinks.push(sent);
            },
            onNoticeDo: (listener) => {
                this.#listeners.set(holderId, listener);
            }
        });
        return new TestProcess(this, holderId, new JsonWebSocketServer(), links);
    }

    /** Delivers what the links carry, and what that causes on them. */
    async deliverLinks(): Promise<void> {
        await settle();
        for (let sent = this.overLinks.shift(); sent; sent = this.overLinks.shift()) {
            this.deliverLinked(sent);
            await settle();
        }
    }

    deliverLinked({ from, notice }: Pick<LinkedNotice, 'from' | 'notice'>): void {
        for (const [holderId, listener] of this.#listeners) {
            if (holderId !== from) {
                listener({ peerStreamId: from, notice: JSON.parse(JSON.stringify(notice)) });
            }
        }
    }
}
