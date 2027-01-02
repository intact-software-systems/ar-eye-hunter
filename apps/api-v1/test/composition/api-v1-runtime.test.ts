import type { RallarServerAppInbox } from '@shared-server/mod.ts';
import { ViewWatchRepository } from '@shared-server/rallar-system/view-watch/view-watch-repository.ts';
import { ViewWatchService } from '@shared-server/rallar-system/view-watch/view-watch-service.ts';
import type { AdminOperationsReplicaLinks, AdminOperationsRtcSignalCounts } from '@shared/api/admin-operations-types.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { createTestServerAppInbox } from '../../../../packages/tests/shared-server/rallar-server/create-test-server-app-inbox.ts';
import { NO_RTC_SIGNAL_COUNTS } from '../../../../packages/tests/shared-server/rallar-system/communication/rtc-signaling-fixture.ts';
import { FakeRuntimeStateRepository } from '../../../../packages/tests/shared-server/runtime-state/test-support/fake-runtime-state-repository.ts';

import { AuthPasswordDerivationAdmission } from '@shared-server/rallar-system/auth/credentials/auth-password-derivation-admission.ts';
import type { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import type { ClientRestSnapshotReadSelector } from '@shared-server/rallar-system/client-state/snapshot/client-rest-snapshot-read-selector.ts';
import type { GroupRestSnapshotReadSelector } from '@shared-server/rallar-system/group-state/snapshot/group-rest-snapshot-read-selector.ts';
import type { GroupStateCurrentSnapshotCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts';
import type { GroupStateMembershipCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-membership-cache.ts';
import type { RallarMiddlewareRuntime } from '@shared-server/rallar-system/middleware/rallar-middleware-runtime.ts';
import {
    createRallarAlmReceiptDiagnosticsRecorder,
    RALLAR_ALM_RECEIPT_DIAGNOSTICS_CAPACITY,
    type RallarAlmReceiptDiagnosticsRecorder
} from '@shared-server/rallar-system/observability/alm-receipt-diagnostics.ts';
import type { RallarGroupFormationMetricsRecorder } from '@shared-server/rallar-system/observability/formation-metrics.ts';
import type { SessionRouteHandover } from '@shared-server/rallar-system/websocket/session-route/session-route-handover.ts';
import { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import {
    createDefaultWsQueueBoxServerCapacityCounts,
    type WsQueueBoxServerCapacityCounts
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';
import { JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import type { RtcDeadLinkReportInboxService } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-inbox-service.ts';

import type { ApiV1BackgroundTaskLifecycle } from '../../src/composition/api-v1-background-task-lifecycle.ts';
import { requireApiV1Runtime, type ApiV1Runtime } from '../../src/composition/api-v1-runtime.ts';
import type { ApiV1TopologyServices } from '../../src/composition/create-api-v1-topology-services.ts';
import { createTestSessionRouteHandover } from '../create-test-session-route-handover.ts';

test('requireApiV1Runtime preserves every complete API capability identity', () => {
    const runtime = createRuntimeCandidate();
    const additions = createRuntimeAdditions();

    const complete = requireApiV1Runtime({ runtime, ...additions });

    assert.equal(complete.clientStateService, runtime.clientStateService);
    assert.equal(complete.groupStateService, runtime.groupStateService);
    assert.equal(
        complete.rtcTopologyPublicationRepository,
        runtime.rtcTopologyPublicationRepository
    );
    assert.equal(
        complete.rtcTopologyExecutionRepository,
        runtime.rtcTopologyExecutionRepository
    );
    assert.equal(complete.rtcTopologyDelivery, runtime.rtcTopologyDelivery);
    assert.equal(complete.rtcTopologyReplay, runtime.rtcTopologyReplay);
    assert.equal(complete.appAuthInboxService, runtime.appAuthInboxService);
    assert.equal(complete.appInbox, additions.appInbox);
    assert.equal(complete.viewWatches, additions.viewWatches);
    assert.equal(complete.sessionRoutes, additions.sessionRoutes);
    assert.equal(complete.authSessionRepository, additions.authSessionRepository);
    assert.equal(complete.runtimeStateReader, additions.runtimeStateReader);
    assert.equal(
        complete.clientRestSnapshotReadSelector,
        additions.clientRestSnapshotReadSelector
    );
    assert.equal(
        complete.groupRestSnapshotReadSelector,
        additions.groupRestSnapshotReadSelector
    );
    assert.equal(complete.groupFormationMetrics, additions.groupFormationMetrics);
    assert.equal(complete.almReceiptDiagnostics, additions.almReceiptDiagnostics);
    assert.equal(complete.almReceiptLosses, additions.almReceiptLosses);
    assert.equal(complete.almCapacityCounts, additions.almCapacityCounts);
    assert.equal(complete.almParkLosses, additions.almParkLosses);
    assert.equal(complete.readAlmDeliveredMarkers, additions.readAlmDeliveredMarkers);
    assert.equal(complete.readReplicaLinks, additions.readReplicaLinks);
    assert.equal(complete.readRtcSignalCounts, additions.readRtcSignalCounts);
    assert.equal(complete.fastMessages, additions.fastMessages);
    assert.equal(complete.roomViewAudience, additions.roomViewAudience);
    assert.equal(complete.roomViewRelay, additions.roomViewRelay);
    assert.equal(complete.groupCurrentSnapshotCache, additions.groupCurrentSnapshotCache);
    assert.equal(complete.groupMembershipCache, additions.groupMembershipCache);
    assert.equal(complete.backgroundTasks, additions.backgroundTasks);
    assert.equal(complete.topologyServices, additions.topologyServices);
    assert.equal(complete.rtcDeadLinkReports, additions.rtcDeadLinkReports);
});

test('requireApiV1Runtime rejects every incomplete shared runtime capability', () => {
    const cases: readonly RuntimeFailureCase[] = [
        {
            name: 'cached client state service',
            overrides: { clientStateService: {} as RallarMiddlewareRuntime['clientStateService'] },
            message: /cached client state service/
        },
        {
            name: 'cached group state service',
            overrides: { groupStateService: {} as RallarMiddlewareRuntime['groupStateService'] },
            message: /cached group state service/
        },
        {
            name: 'RTC topology publication repository',
            overrides: { rtcTopologyPublicationRepository: undefined },
            message: /RTC topology publication repository/
        },
        {
            name: 'RTC topology execution repository',
            overrides: { rtcTopologyExecutionRepository: undefined },
            message: /RTC topology execution repository/
        },
        {
            name: 'RTC topology durable delivery',
            overrides: { rtcTopologyDelivery: undefined },
            message: /RTC topology durable delivery/
        },
        {
            name: 'RTC topology durable replay',
            overrides: { rtcTopologyReplay: undefined },
            message: /RTC topology durable replay/
        },
        {
            name: 'auth AppInbox service',
            overrides: { appAuthInboxService: undefined },
            message: /auth AppInbox service/
        }
    ];

    for (const failureCase of cases) {
        assert.throws(
            () =>
                requireApiV1Runtime({
                    runtime: createRuntimeCandidate(failureCase.overrides),
                    ...createRuntimeAdditions()
                }),
            failureCase.message,
            failureCase.name
        );
    }
});

interface RuntimeFailureCase {
    readonly name: string;
    readonly overrides: Partial<RallarMiddlewareRuntime>;
    readonly message: RegExp;
}

interface RuntimeAdditions {
    readonly appInbox: RallarServerAppInbox;
    readonly viewWatches: ViewWatchService;
    readonly sessionRoutes: SessionRouteHandover;
    readonly authSessionRepository: AuthSessionRepository;
    readonly runtimeStateReader: FakeRuntimeStateRepository;
    readonly passwordDerivationAdmission: AuthPasswordDerivationAdmission;
    readonly clientRestSnapshotReadSelector: ClientRestSnapshotReadSelector;
    readonly groupRestSnapshotReadSelector: GroupRestSnapshotReadSelector;
    readonly groupFormationMetrics: RallarGroupFormationMetricsRecorder;
    readonly almReceiptDiagnostics: RallarAlmReceiptDiagnosticsRecorder;
    readonly almReceiptLosses: WsQueueBoxServerReceiptLosses;
    readonly almCapacityCounts: WsQueueBoxServerCapacityCounts;
    readonly almParkLosses: ALInboundParkLosses;
    readonly readAlmDeliveredMarkers: () => Promise<number>;
    readonly readReplicaLinks: () => AdminOperationsReplicaLinks;
    readonly readRtcSignalCounts: () => AdminOperationsRtcSignalCounts;
    readonly fastMessages: ApiV1Runtime['fastMessages'];
    readonly roomViewAudience: ApiV1Runtime['roomViewAudience'];
    readonly roomViewRelay: ApiV1Runtime['roomViewRelay'];
    readonly groupCurrentSnapshotCache: GroupStateCurrentSnapshotCache;
    readonly groupMembershipCache: GroupStateMembershipCache;
    readonly backgroundTasks: ApiV1BackgroundTaskLifecycle;
    readonly topologyServices: ApiV1TopologyServices;
    readonly rtcDeadLinkReports: RtcDeadLinkReportInboxService;
}

function createRuntimeCandidate(
    overrides: Partial<RallarMiddlewareRuntime> = {}
): RallarMiddlewareRuntime {
    return {
        clientStateService: { observeSnapshot: () => Promise.resolve() },
        groupStateService: {
            readCurrentSnapshot: () => Promise.resolve(undefined)
        },
        rtcTopologyPublicationRepository: {},
        rtcTopologyExecutionRepository: {},
        rtcTopologyDelivery: {},
        rtcTopologyReplay: {},
        appAuthInboxService: {},
        ...overrides
    } as RallarMiddlewareRuntime;
}

function createRuntimeAdditions(): RuntimeAdditions {
    const appInbox = createTestServerAppInbox();
    const runtimeStateReader = new FakeRuntimeStateRepository();
    return {
        appInbox,
        viewWatches: new ViewWatchService({
            appInbox,
            repository: new ViewWatchRepository(runtimeStateReader),
            clients: { listSessionsForPrincipal: async () => [], findSessionEntry: async () => undefined },
            authorizers: {
                'session-preview': { read: async () => null, readRelease: async () => null },
                tournament: { read: async () => null, readRelease: async () => null }
            },
            nowEpochMs: Date.now
        }),
        sessionRoutes: createTestSessionRouteHandover(new JsonWebSocketServer(), undefined).sessionRoutes,
        authSessionRepository: {} as AuthSessionRepository,
        runtimeStateReader,
        passwordDerivationAdmission: new AuthPasswordDerivationAdmission({ maxConcurrentDerivations: 1 }),
        clientRestSnapshotReadSelector: {} as ClientRestSnapshotReadSelector,
        groupRestSnapshotReadSelector: {} as GroupRestSnapshotReadSelector,
        groupFormationMetrics: {} as RallarGroupFormationMetricsRecorder,
        almReceiptDiagnostics: createRallarAlmReceiptDiagnosticsRecorder({
            nowEpochMs: Date.now,
            capacity: RALLAR_ALM_RECEIPT_DIAGNOSTICS_CAPACITY
        }),
        almReceiptLosses: new WsQueueBoxServerReceiptLosses(),
        almCapacityCounts: createDefaultWsQueueBoxServerCapacityCounts(),
        almParkLosses: new ALInboundParkLosses(),
        readAlmDeliveredMarkers: () => Promise.resolve(0),
        readRtcSignalCounts: () => NO_RTC_SIGNAL_COUNTS,
        fastMessages: {} as ApiV1Runtime['fastMessages'],
        roomViewAudience: {} as ApiV1Runtime['roomViewAudience'],
        roomViewRelay: {} as ApiV1Runtime['roomViewRelay'],
        readReplicaLinks: () => ({
            mode: 'disabled' as const,
            links: [],
            refusals: {
                busy: 0,
                silent: 0,
                'hello-refused': 0,
                'unknown-peer': 0,
                'proof-refused': 0,
                'verifier-refused': 0,
                'out-of-turn': 0,
                'frame-too-large': 0
            },
            proofRefusals: {
                'not-a-certificate': 0,
                'wrong-authority': 0,
                'not-yet-valid': 0,
                expired: 0,
                'bad-signature': 0
            },
            notices: { sent: 0, dropped: { 'link-down': 0, 'link-full': 0 } },
            processLocal: true
        }),
        groupCurrentSnapshotCache: {} as GroupStateCurrentSnapshotCache,
        groupMembershipCache: {} as GroupStateMembershipCache,
        backgroundTasks: {} as ApiV1BackgroundTaskLifecycle,
        topologyServices: {} as ApiV1TopologyServices,
        rtcDeadLinkReports: {} as RtcDeadLinkReportInboxService
    };
}
