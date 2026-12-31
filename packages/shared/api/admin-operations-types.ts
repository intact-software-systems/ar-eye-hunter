import type { ALReceiptMode } from '../al-contracts/al-policy.ts';
import type { ALDeliverySettlement } from '../alm/delivery/al-delivery-lifecycle.ts';
import type { RallarGroupFormationMetrics } from '../rtc/group-formation-metrics.ts';
import type { RtcTopologyAdminMetrics } from '../rtc/rtc-topology-admin-metrics.ts';
import type { WsQueueBoxServerCapacityCountsDto } from '../services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import type { GroupTopologyConfigPatch } from './graph-topology-management-types.ts';
import type { GroupRef } from './group-types.ts';
import type { StateScope } from './state-types.ts';

export const ADMIN_METRICS_RESET_CATEGORIES = ['rtc-topology', 'group-formation'] as const;

export const ADMIN_PRUNE_EXPIRED_CATEGORIES = [
    'runtime-state',
    'resource-inbox',
    'resource-inbox-results',
    'app-data'
] as const;

export type AdminMetricsResetCategory = (typeof ADMIN_METRICS_RESET_CATEGORIES)[number];

export type AdminPruneExpiredCategory = (typeof ADMIN_PRUNE_EXPIRED_CATEGORIES)[number];

export type AdminOperationWarning = Readonly<{
    code: string;
    message: string;
    source?: string;
}>;

export type AdminOperationBaseResponse = Readonly<{
    generatedAtEpochMs: number;
    serverId?: string;
    scope?: StateScope;
    warnings: readonly AdminOperationWarning[];
}>;

export type AdminCountByStatus = Readonly<{
    status: string;
    count: number;
}>;

export type AdminCountByTypeStatus = Readonly<{
    typeId: string;
    status: string;
    count: number;
}>;

export type AdminOperationsOverviewResponse =
    & AdminOperationBaseResponse
    & Readonly<{
        health: Readonly<{
            status: 'ok' | 'warning' | 'degraded';
        }>;
        websocket?: Readonly<{
            connectionCount: number;
            openConnectionCount: number;
        }>;
        queues?: Readonly<{
            queuedRows: number;
            resultRows: number;
            expiredRows: number;
        }>;
        realtime?: Readonly<{
            topologyMetrics: RtcTopologyAdminMetrics;
            groupFormationMetrics?: RallarGroupFormationMetrics;
        }>;
        state?: Readonly<{
            activeSessions: number;
            activeGroups: number;
        }>;
        crdt?: Readonly<{
            documents: number;
            updates: number;
            snapshots: number;
            storedUpdateBytes: number;
        }>;
        system?: Readonly<{
            runtimeStateRows: number;
            appDataRows: number;
        }>;
    }>;

export type AdminOperationsQueuesResponse =
    & AdminOperationBaseResponse
    & Readonly<{
        queueRows: Readonly<{
            total: number;
            expired: number;
            byTypeStatus: readonly AdminCountByTypeStatus[];
            oldestQueuedAgeMs?: number;
            oldestReservedAgeMs?: number;
            topPressure: readonly AdminCountByTypeStatus[];
        }>;
        resultRows: Readonly<{
            total: number;
            expired: number;
            byTypeStatus: readonly AdminCountByTypeStatus[];
            topPressure: readonly AdminCountByTypeStatus[];
        }>;
    }>;

/** One message's receipt as the WS server's own outbound owner settled it (D61). */
export interface AdminOperationsAlmReceiptEntry {
    readonly msgId: string;
    /** Under `receiver` the peers are sessions of the frozen audience; under `hop` and `subtree`, next hops. */
    readonly mode: ALReceiptMode;
    readonly confirmedPeerIds: readonly string[];
    /** Every peer that did not confirm and is not outside the audience: still owed, or refused the message. */
    readonly unconfirmedPeerIds: readonly string[];
    readonly lastSettlementKind: ALDeliverySettlement['kind'];
    readonly receiptExhausted: boolean;
    readonly updatedAtEpochMs: number;
    /** The trace of the message's latest receipt fact. */
    readonly traceId: string;
}

export interface AdminOperationsAlmReceiptDiagnostics {
    readonly capacity: number;
    /** The least recently updated first. */
    readonly messages: readonly AdminOperationsAlmReceiptEntry[];
}

/**
 * The receipts the WS server's receipt aggregation lost in this process since it started. The aggregation retries none
 * of them. A failed `end`, `open` or count can still be made good later: by a later `end`, by a copy its sender sends
 * again, or by the retry of the row that asked for the count.
 */
export interface AdminOperationsAlmReceiptLosses {
    /**
     * Confirmation count attempts the receipt record answered `conflict`, one per conflict, from every caller in this
     * process: that attempt wrote no row, and a later attempt for the same recipient may still write it.
     */
    readonly droppedCounts: number;
    /** Deadline passes that found no head: the head expired open, so no terminal receipt was sent; can over-count. */
    readonly expiredOpenReceipts: number;
    /**
     * Ended heads of a client's send whose terminal receipt the outbox answered with a verdict that stores no row and
     * that no later attempt can change (`expired`, `superseded`, a refusal or a skip that names no transient cause).
     */
    readonly unstoredTerminalReceipts: number;
    /** Ended work rows whose claim read no ended head: the head expired before its terminal receipt was written. */
    readonly absentEndedHeads: number;
    /**
     * Ended work rows the work queue gave up on: a delivery that failed on the row's last attempt, a lease that ran out
     * on it, or a claim that ended non-retryable. A row that expires before a claim delivers it is not counted.
     */
    readonly abandonedEndedReceipts: number;
    /**
     * `end` calls of the receipt record that the aggregation made and that rejected, one per call, from every caller in
     * this process; `conflict`, `head-absent` and `not-due` are answers and are not counted. The head stays as it
     * stood and the failure still reaches the caller. A later `end` may still end the receipt: a re-sent copy or ACK
     * that reads the set complete, the repair planning at a retry window, or the deadline work. It includes an `end` a
     * work row started, which that row's retry may repeat, so one receipt can be counted more than once.
     */
    readonly failedEnds: number;
    /**
     * `open` calls of the receipt record that the aggregation made and that rejected, one per call, from every caller in
     * this process; `conflict` and a refused opening are answers and are not counted. The failure still reaches the
     * caller. A copy the sender sends again opens the receipt when it can; until then no terminal receipt can be made.
     * It can over-count: an `open` that fails after its commit is counted.
     */
    readonly failedOpens: number;
    /**
     * Confirmation counts that rejected, one per attempt, from every caller in this process; an attempt that answered
     * `conflict` is in `droppedCounts` instead. The failure still reaches the caller, and unless a later attempt writes
     * that recipient the receipt can end `timed-out` without it. It can over-count: a count that fails after its commit
     * is counted, and one recipient can be counted more than once.
     */
    readonly failedCounts: number;
}

/** What the WS server's inbound runtime lost in this process since it started. */
export interface AdminOperationsAlmInboundLosses {
    /**
     * Parks whose work-row write failed, on either path that parks: can over-count, since a write that fails after its
     * row committed is counted, and a park a later call saves was counted once per failed call before it.
     */
    readonly lostParks: number;
    /** `identity-conflict` NACKs dropped because the refused control's socket was not on this instance. */
    readonly droppedIdentityConflictNacks: number;
    /** NACKs of a list that names nobody in its room (D1433), dropped because its sender's socket was not on this instance. */
    readonly droppedUnreachableListNacks: number;
}

/** Entries this process's in-memory caches hold, counted when read. */
export interface AdminOperationsCacheSizes {
    /** Groups whose current snapshot the group current-snapshot cache keeps, each absent group's null among them. */
    readonly groupAudienceSnapshots: number;
    /**
     * Groups whose group and member rows the group membership cache keeps for client audience reads, each absent
     * group's null among them. These two keys count the process's two version-probed read-through caches.
     */
    readonly groupAudienceMemberships: number;
}

/** One link of this API process to another: whether it is up, for how long, and why not when it is down. */
export type AdminOperationsReplicaLink = Readonly<{
    /** The other process's topology delivery stream id: new at every start of that process. */
    peerStreamId: string;
    status: 'up' | 'down';
    /** How long the link has been in this status, or down for this reason. */
    forMs: number;
    /** Only while down. */
    reason?: string;
    /** Only while up, once a heartbeat has returned: its round trip. */
    roundTripMs?: number;
}>;

/**
 * This process's links to the other API processes. `mode` is `disabled` when the deployment configured no links;
 * `links` is then empty. `refusals` counts the inbound connections this process closed without making them a
 * link, by cause, since it started; a connection TLS refused is not seen and not counted. `proofRefusals` splits
 * the `proof-refused` count by what was wrong with the certificate or the signature. `notices` counts what became of
 * the notices that a session has moved, one for each link: a claim also goes as a PostgreSQL NOTIFY, a release only back
 * the way its claim came. A claim that nobody answers is repeated, which makes good a dropped one of either kind.
 */
export type AdminOperationsReplicaLinks = Readonly<{
    mode: 'disabled' | 'mutual-tls';
    links: readonly AdminOperationsReplicaLink[];
    refusals: Readonly<
        Record<
            | 'busy'
            | 'silent'
            | 'hello-refused'
            | 'unknown-peer'
            | 'proof-refused'
            | 'verifier-refused'
            | 'out-of-turn'
            | 'frame-too-large',
            number
        >
    >;
    proofRefusals: Readonly<
        Record<'not-a-certificate' | 'wrong-authority' | 'not-yet-valid' | 'expired' | 'bad-signature', number>
    >;
    notices: Readonly<{
        sent: number;
        dropped: Readonly<Record<'link-down' | 'link-full', number>>;
    }>;
    processLocal: boolean;
}>;

/**
 * Why this process dropped a direct message (an RTC signal or a fast message) for one recipient, or a copy of one on
 * its way to another process. What is dropped is not kept.
 */
export type AdminOperationsDirectMessageDropReason =
    /** Its deadline had passed when its turn came, before a read of its room answered, or on arrival over a link. */
    | 'expired'
    /**
     * The room it names does not let it pass: its sender or its one recipient is no current member, or, for a fast
     * message, the room takes no application data from this sender now. Counted once a message.
     */
    | 'not-members'
    /** The recipient's connection is here, but this process's own lease is not valid. */
    | 'lease-not-valid'
    /**
     * The recipient's connection is here and did not get it: its socket is closing or over its byte bound, its login
     * expired, or it belongs to another scope.
     */
    | 'not-written'
    /** The recipient's connection is not here, and this process has a link to no other. */
    | 'recipient-not-here'
    /** One copy for each link that is not up. */
    | 'link-down'
    /** One copy for each link whose peer has not answered for too many bytes. */
    | 'link-full'
    /** One copy for each link, for a message over the link's frame bound. */
    | 'too-large'
    /** Too many signals of its sender and recipient were waiting for their turn. Fast messages take no turns. */
    | 'pair-full'
    /** The messages of its kind waiting in this process, for a room read above all, took all the memory they may. */
    | 'process-full'
    /** It came over a link and is no message of its kind that this process's build takes. */
    | 'invalid'
    /** Its delivery threw. */
    | 'failed';

/**
 * What this process did with the direct messages of one kind since it started. `accepted` came from its own clients and
 * `received` over a link, each counted once a message. `written` counts the sockets here that took one, `forwarded` the
 * copies sent over links, and `notHere` the recipients of received ones that have no connection here, which every
 * process but one says of a recipient. `waiting` is no count since the start: it is what waits at the moment of the
 * read, for a room read or behind another signal of its pair, and the memory that takes.
 */
export type AdminOperationsDirectMessageCounts = Readonly<{
    accepted: number;
    received: number;
    written: number;
    forwarded: number;
    notHere: number;
    dropped: Readonly<Record<AdminOperationsDirectMessageDropReason, number>>;
    waiting: Readonly<{ messages: number; bytes: number; }>;
}>;

/**
 * `lateRoomReads` counts the room reads, which signals and fast messages share, whose answer came a second or more after
 * they were sent to the database, so that it let no message pass.
 */
export type AdminOperationsRtcSignalCounts = AdminOperationsDirectMessageCounts & Readonly<{ lateRoomReads: number; }>;

export type AdminOperationsRealtimeResponse =
    & AdminOperationBaseResponse
    & Readonly<{
        websocket: Readonly<{
            connectionCount: number;
            openConnectionCount: number;
            connectionIds: readonly string[];
            openConnectionIds: readonly string[];
        }>;
        rtcTopology: Readonly<{
            metrics: RtcTopologyAdminMetrics;
            processLocal: boolean;
        }>;
        groupFormation: Readonly<{
            metrics?: RallarGroupFormationMetrics;
            processLocal: boolean;
        }>;
        almReceipts: Readonly<{
            diagnostics: AdminOperationsAlmReceiptDiagnostics;
            losses: AdminOperationsAlmReceiptLosses;
            processLocal: boolean;
        }>;
        almCapacity: Readonly<{
            counts: WsQueueBoxServerCapacityCountsDto;
            processLocal: boolean;
        }>;
        almInbound: Readonly<{
            losses: AdminOperationsAlmInboundLosses;
            processLocal: boolean;
        }>;
        caches: AdminOperationsCacheSizes & Readonly<{ processLocal: boolean; }>;
        /**
         * `exhaustedRowsByType`: the outbox rows this process released `FAILED` after their last attempt failed, since
         * it started, by the type of work they carry. A row whose lease lapses on its last attempt stays `RESERVED` and
         * is not counted. A restart resets it, and in a cluster each server counts only its own.
         */
        appOutbox: Readonly<{ exhaustedRowsByType: Readonly<Record<string, number>>; processLocal: boolean; }>;
        replicaLinks: AdminOperationsReplicaLinks;
        rtcSignals: Readonly<{ counts: AdminOperationsRtcSignalCounts; processLocal: boolean; }>;
        /** The messages applications sent as fast (D1425). */
        fastMessages: Readonly<{ counts: AdminOperationsDirectMessageCounts; processLocal: boolean; }>;
        /**
         * `deliveredMarkers`: the unexpired delivered markers the WS server's shared inbound store holds, read from the
         * store when asked; uncapped, each marker leaves at its expiry.
         */
        alm: Readonly<{ deliveredMarkers: number; processLocal: boolean; }>;
    }>;

export type AdminOperationsStateResponse =
    & AdminOperationBaseResponse
    & Readonly<{
        clients: Readonly<{
            totalPrincipals: number;
            onlinePrincipals: number;
            activeSessions: number;
        }>;
        groups: Readonly<{
            activeGroups: number;
            totalActiveMembers: number;
            onlineMembers: number;
            byStatus?: readonly AdminCountByStatus[];
        }>;
        events: Readonly<{
            recentClientEvents: number;
            recentGroupEvents: number;
        }>;
    }>;

export type AdminOperationsCrdtResponse =
    & AdminOperationBaseResponse
    & Readonly<{
        documents: Readonly<{
            total: number;
            byLifecycle: readonly AdminCountByStatus[];
            byScopeType: readonly AdminCountByTypeStatus[];
        }>;
        storage: Readonly<{
            updates: number;
            snapshots: number;
            storedUpdateBytes: number;
        }>;
    }>;

export type AdminOperationsSystemResponse =
    & AdminOperationBaseResponse
    & Readonly<{
        runtimeState: Readonly<{
            rows: number;
            expiredRows: number;
            byNamespace: readonly AdminCountByStatus[];
        }>;
        appData: Readonly<{
            rows: number;
            expiredRows: number;
            byNamespaceStore: readonly AdminCountByTypeStatus[];
        }>;
        stateEvents: Readonly<{
            clientEvents: number;
            groupEvents: number;
        }>;
        configuration: Readonly<{
            sqlBackend?: string;
            dbPubSub?: string;
        }>;
    }>;

export type AdminMetricsResetRequest = Readonly<{
    requestId?: string;
    categories?: readonly AdminMetricsResetCategory[];
    reason?: string;
}>;

export type AdminTopologyRecomputeRequest = Readonly<{
    groupRef: GroupRef;
    publish?: boolean;
    options?: GroupTopologyConfigPatch;
    reason?: string;
}>;

export type AdminPruneExpiredRequest = Readonly<{
    categories?: readonly AdminPruneExpiredCategory[];
    appData?: Readonly<{
        namespace?: string;
        storeName?: string;
    }>;
    dryRun?: boolean;
    reason?: string;
}>;

export interface AdminMetricsResetSnapshot {
    readonly rtcTopology?: RtcTopologyAdminMetrics;
    readonly groupFormation?: RallarGroupFormationMetrics;
}

/** `before` and `after` carry exactly the categories the request reset. */
export interface AdminMetricsResetResultResponse extends AdminOperationBaseResponse {
    readonly operation: 'metrics.reset';
    readonly status: 'completed';
    readonly changed: boolean;
    readonly before: AdminMetricsResetSnapshot;
    readonly after: AdminMetricsResetSnapshot;
}

export type AdminPruneExpiredCategoryResult = Readonly<{
    category: AdminPruneExpiredCategory;
    expiredRows: number;
    deletedRows: number;
    dryRun: boolean;
}>;

export interface AdminPruneExpiredResultResponse extends AdminOperationBaseResponse {
    readonly serverId: string;
    readonly operation: 'maintenance.prune-expired';
    readonly status: 'dry-run' | 'queued' | 'completed';
    readonly changed: boolean;
    readonly jobId: string;
    readonly results: readonly AdminPruneExpiredCategoryResult[];
}

export type AdminOperationResultResponse = AdminMetricsResetResultResponse | AdminPruneExpiredResultResponse;
