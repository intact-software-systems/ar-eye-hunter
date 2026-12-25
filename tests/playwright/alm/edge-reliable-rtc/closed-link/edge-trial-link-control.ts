import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';

import type { EdgeTrialLinkPorts } from '../edge-trial-contract.ts';
import { HeldRtcLinks } from './held-rtc-links.ts';

/** The page's half of closing one of its links; the packets of a link that dies in silence are dropped outside the browser. */
export class EdgeTrialLinkControl {
    private readonly connections: WebRtcConnectionService;
    private readonly heldLinks: HeldRtcLinks;

    constructor(connections: WebRtcConnectionService) {
        this.connections = connections;
        this.heldLinks = new HeldRtcLinks((peerId) => connections.readPeer(peerId)?.connection.status.pc);
    }

    start(): void {
        this.heldLinks.start();
    }

    hold(peerId: string): void {
        this.heldLinks.hold(peerId);
    }

    async release(peerId: string): Promise<void> {
        await this.heldLinks.release(peerId);
    }

    /** The attempts already made still count, as when the platform itself drops a dead connection. */
    disconnect(peerId: string): void {
        this.connections.disconnectPeer(peerId, { resetAttemptBudget: false });
    }

    async readPorts(peerId: string): Promise<EdgeTrialLinkPorts> {
        const stats: ReadonlyMap<string, Readonly<Record<string, string | number>>> = new Map(
            await this.connections.readPeer(peerId)!.connection.status.pc!.getStats()
        );
        const transport = [...stats.values()].find(({ type }) => type === 'transport')!;
        const pair = stats.get(String(transport.selectedCandidatePairId))!;
        return {
            localPort: Number(stats.get(String(pair.localCandidateId))!.port),
            remotePort: Number(stats.get(String(pair.remoteCandidateId))!.port)
        };
    }
}
