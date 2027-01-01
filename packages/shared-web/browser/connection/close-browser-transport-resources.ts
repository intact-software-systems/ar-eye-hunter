import type { RallarSessionHeartbeat } from '@shared-web/browser/rallar-connection-facade.ts';
import type { ALRuntimeStorage } from '@shared/alm/storage/al-runtime-storage.ts';
import type { WebRtcOverlayMulticastManager } from '@shared/multicast/web-rtc-overlay-multicast-manager.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import type { WebRtcConnectionService } from '@shared/services/web-rtc-connection-service.ts';
import type { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import type { WebRtcRxStreamerService } from '@shared/services/web-rtc-rx-streamer-service.ts';
import type { WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';

import type { BrowserServerClockSession } from './server-clock/browser-server-clock-session.ts';

export namespace CloseBrowserTransportResources {
    /** Startup can fail between acquisitions; each acquired resource still has one cleanup owner. */
    export interface Input {
        readonly serverClock?: Pick<BrowserServerClockSession.Port, 'close' | 'keepLastReadingFor'>;
        readonly heartbeat?: RallarSessionHeartbeat;
        readonly rtcRxStreamer?: WebRtcRxStreamerService;
        readonly webRtcGroupManager?: WebRtcGroupManager;
        readonly webRtcConnectionService?: WebRtcConnectionService;
        readonly webRtcOverlayMulticastManager?: WebRtcOverlayMulticastManager;
        readonly qboxEngine?: InboxOutboxEngine;
        readonly webSocketQueueBox?: WsQueueBoxClientService;
        readonly runtimeStorage?: ALRuntimeStorage;
    }
}

/**
 * The longest that the links stay open for the last confirmations, which a signature each delays by a millisecond or so. A
 * page that is hidden away may never see it end: its links then close with it.
 */
const LAST_CONFIRMATIONS_WAIT_MS = 100;

interface CleanupStep {
    readonly run: () => void | Promise<void>;
    /** It would stop a confirmation from leaving, or follows a step that would. */
    readonly afterConfirmations: boolean;
}

/**
 * Cancels every acquired transport synchronously, then joins all completion-bearing cleanup. Only a page that still owes
 * confirmations sends them first, and the steps that would stop them from leaving wait for that.
 */
export async function closeBrowserTransportResources(
    resources: CloseBrowserTransportResources.Input,
    reason = 'rallar-disconnect'
): Promise<void> {
    const failures: Error[] = [];
    const completions: Promise<void>[] = [];
    const leaving = sendLastConfirmations(resources, failures);
    for (const { run, afterConfirmations } of toCleanupSteps(resources, reason)) {
        try {
            completions.push(afterConfirmations && leaving !== undefined ? leaving.then(run) : Promise.resolve(run()));
        }
        catch (caught) {
            failures.push(toError(caught));
        }
    }
    for (const outcome of await Promise.allSettled(completions)) {
        if (outcome.status === 'rejected') {
            failures.push(toError(outcome.reason));
        }
    }
    try {
        await resources.runtimeStorage?.close();
    }
    catch (caught) {
        failures.push(toError(caught));
    }
    if (failures.length > 0) {
        throw new AggregateError(failures, 'Browser transport cleanup failed');
    }
}

function toCleanupSteps(resources: CloseBrowserTransportResources.Input, reason: string): readonly CleanupStep[] {
    const {
        serverClock,
        heartbeat,
        rtcRxStreamer,
        webRtcGroupManager,
        webRtcConnectionService,
        webRtcOverlayMulticastManager,
        qboxEngine,
        webSocketQueueBox
    } = resources;
    return [
        { run: () => serverClock?.close(), afterConfirmations: false },
        { run: () => heartbeat?.stop(), afterConfirmations: false },
        { run: () => rtcRxStreamer?.dispose(), afterConfirmations: false },
        { run: () => webRtcGroupManager?.stopReconcileWakes(), afterConfirmations: false },
        { run: () => webRtcConnectionService?.closeHeldInboundSignals(), afterConfirmations: false },
        { run: () => disconnectBrowserTransportPeers(webRtcConnectionService), afterConfirmations: true },
        { run: () => webRtcConnectionService?.disposeNativeObservations(), afterConfirmations: true },
        { run: () => rtcRxStreamer?.stopLocalMedia('all'), afterConfirmations: false },
        { run: () => webRtcOverlayMulticastManager?.dispose(), afterConfirmations: true },
        { run: () => qboxEngine?.stop(), afterConfirmations: false },
        { run: () => webSocketQueueBox?.close(1000, reason), afterConfirmations: false }
    ];
}

/** Undefined when the page owes none. Whatever ended the connection ended its clock first, so they go by its last reading. */
function sendLastConfirmations(
    { serverClock, rtcRxStreamer }: CloseBrowserTransportResources.Input,
    failures: Error[]
): Promise<void> | undefined {
    const send = () => waitAtMost(rtcRxStreamer?.flushConfirmations(), LAST_CONFIRMATIONS_WAIT_MS);
    try {
        return serverClock === undefined ? send() : serverClock.keepLastReadingFor(send);
    }
    catch (caught) {
        failures.push(toError(caught));
        return undefined;
    }
}

function waitAtMost(work: Promise<void> | undefined, longestMs: number): Promise<void> | undefined {
    if (work === undefined) {
        return undefined;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, longestMs);
    return Promise.race([work, promise]).finally(() => clearTimeout(timer));
}

function disconnectBrowserTransportPeers(service: WebRtcConnectionService | undefined): void {
    const failures: Error[] = [];
    for (const peerId of service?.knownPeerIds() ?? []) {
        try {
            service?.disconnectPeer(peerId);
        }
        catch (caught) {
            failures.push(toError(caught));
        }
    }
    if (failures.length > 0) {
        throw new AggregateError(failures, 'Browser peer cleanup failed');
    }
}

/** Optional cleanup diagnostics cannot interrupt connection retirement or replace its primary failure. */
export function reportBrowserConnectionCleanupFailure(error: Error): void {
    try {
        console.error('Browser connection cleanup failed:', error);
    }
    catch { /* Keep cleanup and the primary failure intact even when diagnostics fail. */ }
}
