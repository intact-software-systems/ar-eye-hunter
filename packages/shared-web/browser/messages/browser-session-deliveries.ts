import { toAuthSessionKey } from '@shared-web/browser/auth/to-auth-session-key.ts';
import type { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import type { BrowserTransportRuntimePort } from '@shared-web/browser/connection/browser-transport-runtime.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarUnsubscribe } from '@shared-web/browser/rallar-shared-contracts.ts';
import { AL_RECEIPT_DEADLINE_GRACE_MS } from '@shared/al-contracts/al-control.ts';
import type { ALDeliveryLifecycle, ALDeliverySettlementSink } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import type { RtcSignalingDiagnostics } from '@shared/webrtc/rtc-signaling-diagnostics.ts';

import type { BrowserRallarDeliveryRegistry } from './browser-rallar-delivery-registry.ts';

/** Owns volatile delivery observation for the browser's shared authenticated session. */
export class BrowserSessionDeliveries {
    readonly settle: ALDeliverySettlementSink;
    /** What each connect's epoch reports to: both carriers settle here, and the epoch relays what this tab does not hold. */
    readonly observers: BrowserDeliverySettlements.Observers;
    private sessionKey: string | undefined;
    private readonly sessionEnds = new SynchronousNotifications<void>((error) =>
        console.error('Error ending a Rallar delivery session', error)
    );
    private readonly deliveries: BrowserRallarDeliveryRegistry;
    private readonly transport: Pick<
        BrowserTransportRuntimePort,
        'deliverySettlements' | 'readMiddleware' | 'readRtcCaptureReceipt'
    >;
    private readonly readSession: () => AuthSession | undefined;

    constructor(
        deliveries: BrowserRallarDeliveryRegistry,
        transport: Pick<
            BrowserTransportRuntimePort,
            'deliverySettlements' | 'readMiddleware' | 'readRtcCaptureReceipt'
        >,
        readSession: () => AuthSession | undefined
    ) {
        this.deliveries = deliveries;
        this.transport = transport;
        this.readSession = readSession;
        this.settle = (event) => deliveries.record(event);
        this.observers = {
            ws: this.settle,
            rtc: this.settle,
            holds: (msgId) => deliveries.getHandle(msgId) !== undefined
        };
    }

    beginSession(session: AuthSession): void {
        if (this.matches(session)) {
            return;
        }
        this.sessionKey = toAuthSessionKey(session);
        this.releaseSession();
    }

    endSession(session: AuthSession): void {
        if (!this.matches(session)) {
            return;
        }
        this.sessionKey = undefined;
        this.releaseSession();
    }

    /**
     * Runs synchronously at each session end, before the session's observations are released, so it can still
     * settle them. A listener's error is reported and never keeps the session from ending.
     */
    onSessionEnd(listener: () => void): RallarUnsubscribe {
        const subscription = this.sessionEnds.subscribe(listener);
        return () => subscription.unsubscribe();
    }

    capture(context: ApiMiddleware): BrowserDeliverySettlements.Epoch | undefined {
        if (this.transport.readMiddleware() !== context) {
            return undefined;
        }
        return this.transport.deliverySettlements.capture();
    }

    readRtcCapture(context: ApiMiddleware): RtcSignalingDiagnostics.Readout<RtcSignalingDiagnostics.CaptureReceipt> {
        if (this.captureOwnershipFailure(context) !== undefined) {
            return Object.freeze({ status: 'unavailable', reason: 'scope-disposed' });
        }
        const receipt = this.transport.readRtcCaptureReceipt();
        return Object.freeze(
            receipt ? { status: 'observed', value: receipt } : { status: 'unavailable', reason: 'absent' }
        );
    }

    /**
     * The time a message's deadline is judged at: the latest possible server time on the page's current connection, as
     * the clock of the connection it left on ends with it. Undefined while the page has none, when no deadline can be
     * judged. For a message of an earlier connection it lags by the grace a terminal receipt outlives the deadline
     * (D1489), except one admitted to memory alone: its receipt row ends with its connection, but for the case D1489 names.
     */
    readDeadlineEpochMs(sentOn: ApiMiddleware, { evidence }: ALDeliveryLifecycle): number | undefined {
        const current = this.transport.readMiddleware();
        const nowMs = current?.serverTime.readWindow().right?.latestEpochMs;
        return nowMs === undefined || current === sentOn || evidence.admittedDurable === false
            ? nowMs
            : nowMs - AL_RECEIPT_DEADLINE_GRACE_MS;
    }

    /** The server's time on the page's current connection, or the last one `context` read while the page has none. */
    readWorkEpochMs(context: ApiMiddleware): number {
        return (this.transport.readMiddleware() ?? context).serverTime.readWorkEpochMs();
    }

    captureOwnershipFailure(context: ApiMiddleware): 'session-not-current' | 'middleware-not-current' | undefined {
        const session = this.readSession();
        if (session === undefined || toAuthSessionKey(session) !== toAuthSessionKey(context.session)) {
            return 'session-not-current';
        }
        return this.transport.readMiddleware() !== context ? 'middleware-not-current' : undefined;
    }

    private releaseSession(): void {
        this.sessionEnds.publishLatest(undefined);
        this.deliveries.releaseAll();
    }

    private matches(session: AuthSession): boolean {
        return this.sessionKey === toAuthSessionKey(session);
    }
}
