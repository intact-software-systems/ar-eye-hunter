import type {
    RallarAuthRuntimePort,
    RallarBrowserFacadeRuntimeContext,
    RallarConnectionRuntimePort
} from '@shared-web/browser/composition/browser-facade-runtime-state.ts';
import type {
    BrowserTransportRuntime,
    BrowserTransportRuntimePort
} from '@shared-web/browser/connection/browser-transport-runtime.ts';
import type { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import type { BrowserMessageHandOvers } from '@shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts';
import type {
    ApiMiddleware,
    RallarConnectionOperations,
    RallarDefaults,
    RallarScopedOperationOptions
} from '@shared-web/browser/rallar-connection-facade.ts';
import type { RallarOperationOptions } from '@shared-web/browser/rallar-operation-options.ts';
import { BrowserSessionAuthOperations } from '@shared-web/browser/session/browser-session-auth-operations.ts';
import type { BrowserTabSession } from '@shared-web/browser/session/browser-tab-session.ts';
import type { RallarAuthFacade } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { RallarLifecycleCoordinator } from '@shared-web/browser/session/rallar-lifecycle-coordinator.ts';
import { BrowserSessionAuthLifecycle } from '@shared-web/browser/session/session-auth-lifecycle.ts';
import { BrowserSessionConnectionLifecycle } from '@shared-web/browser/session/session-connection-lifecycle.ts';
import { createRallarSessionConnectionOperations } from '@shared-web/browser/session/session-connection-operations.ts';
import { SessionPublicationCrypto } from '@shared-web/browser/session/session-publication-crypto.ts';
import type { ALQosInputProvider } from '@shared/al-contracts/al-policy.ts';
import type { ALPublicationStageLimits } from '@shared/al-contracts/publication/al-publication-stage-limits.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import type { ALOrderedTrackRateLimits } from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import type { ALStorageEventSink } from '@shared/alm/storage/al-storage-event.ts';
import type { ALVolatileSessionLimits } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { toGroupPresencePublicationKey } from '@shared/api/group-presence/to-group-presence-publication-key.ts';
import type { GroupPresencePublicationKey } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import type { RtcPublicationProofVerifierPort } from '@shared/multicast/publication/rtc-publication-proof-verifier-port.ts';
import type { RtcTopicSubscriptionReader } from '@shared/multicast/publication/rtc-topic-subscription-reader.ts';
import type { PublicationKeyStore } from '@shared/signature/publication-key-store.ts';

export interface CreateRallarSessionControllerOptions {
    readonly qosProvider: ALQosInputProvider;
    readonly readVolatileSessionLimits: () => ALVolatileSessionLimits;
    readonly readPublicationStageLimits: () => ALPublicationStageLimits;
    readonly readOrderedTrackRateLimits: () => ALOrderedTrackRateLimits;
    readonly sessionDeliveries: BrowserSessionDeliveries;
    readonly onResyncRequired: (resync: ALInboundResyncRequired, storage: ALStorageEventSink) => void;
    readonly onOrderingSkip: (skip: ALInboundOrderingSkip) => void;
    readonly appHandOvers: BrowserMessageHandOvers;
    readonly connectionRuntime: RallarConnectionRuntimePort;
    readonly transportRuntime: BrowserTransportRuntimePort;
    readonly authRuntime: RallarAuthRuntimePort;
    readonly stateRuntime: Pick<RallarBrowserFacadeRuntimeContext, 'clearCurrentRoom'>;
    readonly lifecycle: RallarLifecycleCoordinator;
    /** The page's WebCrypto, which signs with the key pair of the session the page is signed into. */
    readonly subtle: SubtleCrypto | undefined;
    /** Where the pages of a session share its key pair. */
    readonly publicationKeyStore: PublicationKeyStore;
    readonly publicationVerifier: RtcPublicationProofVerifierPort;
    readonly topicSubscriptions: RtcTopicSubscriptionReader;
    readonly emitState: () => void;
    readonly closeDataScopes: (session: AuthSession) => Promise<void>;
    /** The page's pin of the session its tab runs as. */
    readonly tabSession: BrowserTabSession;
}

export interface RallarSessionController {
    readonly connectionOperations: RallarConnectionOperations;
    readonly auth: RallarAuthFacade;
    connect(options?: RallarScopedOperationOptions): Promise<ApiMiddleware>;
    connectWithRtcCapture(options?: RallarScopedOperationOptions): Promise<BrowserTransportRuntime.Connection>;
    acquireConnection(options?: RallarScopedOperationOptions): Promise<ApiMiddleware>;
    disconnect(): Promise<void>;
    readMiddleware(): ApiMiddleware | undefined;
    requireMiddleware(): ApiMiddleware;
    /** The topic policy the page read at its last connect, kept through a disconnect and a logout; none before one. */
    readWsTopicPolicy(): RallarServerWsTopicPolicy | undefined;
    requireSession(): AuthSession;
    /**
     * The session the tab runs as, read at send time: undefined once another tab stored another session (D1135), and
     * while the browser blocks the storage.
     */
    readSession(): AuthSession | undefined;
    /**
     * The public half of the session's key, which room entry registers on the presence row; `null` for a keyless page.
     */
    readPublicationKey(): Promise<GroupPresencePublicationKey | null>;
    readDefaults(): RallarDefaults | undefined;
    readDefaultScope(): StateScope | undefined;
    resolveOperationOptions<T extends RallarOperationOptions>(
        options: T
    ): T & RallarOperationOptions;
    resolveOperationScope(scope?: StateScope): StateScope | undefined;
    runAuthAwareOperation<T>(operation: () => T | Promise<T>): Promise<T>;
    runRoomLeave: BrowserSessionAuthLifecycle['runRoomLeave'];
    waitForAuthEnd(): Promise<void>;
}

export function createRallarSessionController(
    options: CreateRallarSessionControllerOptions
): RallarSessionController {
    const publicationCrypto = new SessionPublicationCrypto({
        subtle: options.subtle,
        store: options.publicationKeyStore
    });
    const connectionLifecycle = new BrowserSessionConnectionLifecycle({
        qosProvider: options.qosProvider,
        readVolatileSessionLimits: options.readVolatileSessionLimits,
        readPublicationStageLimits: options.readPublicationStageLimits,
        readOrderedTrackRateLimits: options.readOrderedTrackRateLimits,
        sessionDeliveries: options.sessionDeliveries,
        onResyncRequired: options.onResyncRequired,
        onOrderingSkip: options.onOrderingSkip,
        appHandOvers: options.appHandOvers,
        connectionRuntime: options.connectionRuntime,
        transportRuntime: options.transportRuntime,
        lifecycle: options.lifecycle,
        publicationCrypto,
        publicationVerifier: options.publicationVerifier,
        topicSubscriptions: options.topicSubscriptions,
        clearCurrentRoom: options.stateRuntime.clearCurrentRoom
    });
    const authLifecycle = new BrowserSessionAuthLifecycle({
        sessionDeliveries: options.sessionDeliveries,
        newRequestId: crypto.randomUUID.bind(crypto),
        connectionRuntime: options.connectionRuntime,
        transportRuntime: options.transportRuntime,
        authRuntime: options.authRuntime,
        connectionLifecycle,
        emitState: options.emitState,
        closeDataScopes: async (session) => {
            publicationCrypto.stop(session.sessionId);
            await options.closeDataScopes(session);
        },
        tabSession: options.tabSession
    });
    const connectionOperations = createRallarSessionConnectionOperations({
        connectionRuntime: options.connectionRuntime,
        transportRuntime: options.transportRuntime,
        authLifecycle
    });
    const auth = new BrowserSessionAuthOperations({
        connectionRuntime: options.connectionRuntime,
        authLifecycle
    });

    return {
        connectionOperations,
        auth,
        connect: (connectionOptions) => authLifecycle.connect(connectionOptions),
        connectWithRtcCapture: (connectionOptions) => authLifecycle.connectWithRtcCapture(connectionOptions),
        acquireConnection: (connectionOptions) => authLifecycle.acquireConnection(connectionOptions),
        disconnect: () => authLifecycle.disconnect(),
        readMiddleware: () => options.connectionRuntime.readMiddleware(),
        requireMiddleware: () => options.connectionRuntime.requireMiddleware(),
        readWsTopicPolicy: () => options.transportRuntime.readWsTopicPolicy(),
        requireSession: () => authLifecycle.requireSession(),
        readSession: () => options.tabSession.readUnlessBlocked(),
        readPublicationKey: async () =>
            toGroupPresencePublicationKey(await publicationCrypto.read(authLifecycle.requireSession().sessionId)),
        readDefaults: () => options.connectionRuntime.readDefaults(),
        readDefaultScope: () => options.connectionRuntime.readDefaultScope(),
        resolveOperationOptions: (operationOptions) =>
            options.connectionRuntime.resolveOperationOptions(operationOptions),
        resolveOperationScope: (scope) => options.connectionRuntime.resolveOperationScope(scope),
        runAuthAwareOperation: (operation) => authLifecycle.runAuthAwareOperation(operation),
        runRoomLeave: (leave) => authLifecycle.runRoomLeave(leave),
        waitForAuthEnd: () => authLifecycle.waitForAuthEnd()
    };
}
