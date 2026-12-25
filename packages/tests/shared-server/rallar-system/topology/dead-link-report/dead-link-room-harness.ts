import { GroupLifecyclePolicyRepository } from '@shared-server/rallar-system/group-state/persistence/group-lifecycle-policy-repository.ts';
import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { GroupTopologyConfigRepository } from '@shared-server/rallar-system/topology/config/persistence/group-topology-config-repository.ts';
import type { RtcDeadLinkReportResult } from '@shared-server/rallar-system/topology/dead-link-report/compute-rtc-dead-link-report.ts';
import { RtcDeadLinkReportInboxService } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-inbox-service.ts';
import { readRtcDeadLinkReportsOfRoom } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-repository.ts';
import {
    computeRtcDeadLinkReportWrite,
    decodeStoredRtcDeadLinkReport,
    RTC_DEAD_LINK_REPORTS_NAMESPACE,
    type StoredRtcDeadLinkReport
} from '@shared-server/rallar-system/topology/dead-link-report/stored-rtc-dead-link-report.ts';
import { RtcTopologyExecutionRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-execution-repository.ts';
import { RtcTopologySnapshotRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import { RTC_TOPOLOGY_PUBLICATIONS_NAMESPACE } from '@shared-server/rallar-system/topology/publication/rtc-topology-publication-repository-contracts.ts';
import { createRtcTopologyWorkHandler } from '@shared-server/rallar-system/topology/replay/work/create-rtc-topology-work-handler.ts';
import { RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-input-fingerprint.ts';
import { createGroupTopologyRuntimeOwners } from '@shared-server/rallar-system/topology/runtime/create-group-topology-runtime-owners.ts';
import { RallarRtcTopologyService } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultGroupLifecyclePolicy } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import type { GroupLifecycleState, GroupTopologyReplanningMode } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import type { RtcTopologyPlanRecord } from '@shared/api/topology-plan/rtc-topology-plan-record.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { RTC_TOPOLOGY_OUTBOX_TOPIC } from '@shared/queuebox/rtc-topology-work-entry-contract.ts';
import type { RtcDeadLinkReportRequest } from '@shared/rtc/rtc-dead-link-report-request.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { authSession } from '../../group-state/group-state-test-runtime.ts';
import {
    createAuthorityHarness,
    createResilience,
    SCOPE,
    type AuthorityHarness
} from '../../group-state/inbox/group-state-inbox-test-runtime.ts';
import {
    appointDeadLinkRoomLeader,
    createReportRepository,
    seedDeadLinkRoom,
    seedLayouts,
    toReportId,
    type DeadLinkRoomPlayer
} from './rtc-dead-link-report-test-fixtures.ts';

export const DEAD_LINK_ROOM = { ...SCOPE, groupId: 'dead-link-room' };
export const DEAD_LINK_SESSION_LIFETIME_MS = 3_600_000;

const PLAYERS: readonly DeadLinkRoomPlayer[] = [
    { principalId: 'alice', sessionId: 'alice-session' },
    { principalId: 'alice', sessionId: 'alice-second-session' },
    { principalId: 'bob', sessionId: 'bob-session' },
    { principalId: 'carol', sessionId: 'carol-session' }
];
export interface ReportOverrides extends Partial<Omit<RtcDeadLinkReportRequest, 'groupRef'>> {
    readonly alSenderId?: string;
}

export interface DeadLinkRoomHarness {
    readonly harness: AuthorityHarness;
    readonly clock: { nowEpochMs: number; };
    issueSession(principalId: string, session: Readonly<{ sessionId: string; accessToken: string; }>): Promise<void>;
    /** Alice's first session reports Bob for the first time, but for what the case changes. */
    report(overrides: ReportOverrides): Promise<void>;
    /** The rows of the room's topology work, in the order they were queued. */
    readPlanWork(): readonly ResourceEntry[];
    /** Runs the plan work that is due and not done; a work that is not done stays queued. */
    runPlanWork(): Promise<void>;
    /** Runs one row of plan work whether it is due or not, as a server whose clock is ahead of the queue's would. */
    runPlanWorkEntry(entry: ResourceEntry): Promise<void>;
    leave(sessionId: string): Promise<void>;
    /** The session says that it is about to leave, and is still in the room. */
    startLeaving(sessionId: string): Promise<void>;
    /** The session leaves and is back under its id, connected at a time that its server's clock gives. */
    rejoin(sessionId: string, connectedAtEpochMs: number): Promise<void>;
    /** The session is alive: its presence lasts longer, and is the same presence. */
    heartbeat(sessionId: string): Promise<void>;
    /** Configures the kind of the room's layout, with three links a player at most; a player that joins a mesh gets two. */
    useKind(topologyKind: 'tree' | 'mesh'): Promise<void>;
    /** The session leads the room from now on, so its tree is built around it once no report counts. */
    appointLeader(player: DeadLinkRoomPlayer): Promise<void>;
    setLifecycle(lifecycleState: GroupLifecycleState, replanning: GroupTopologyReplanningMode): Promise<void>;
    readLayout(): Promise<RallarOverlayTopologySnapshot>;
    /** The plan records of the layouts that the room's work published, oldest first. */
    readPlanRecords(): Promise<readonly RtcTopologyPlanRecord[]>;
    /** How often the service woke the queues. */
    countWakes(): number;
    /** Runs once, just before the next transaction begins: another server's write in between. */
    beforeNextTransaction(write: () => Promise<void>): void;
    /** A report by another session of Alice about the given player holds the place from now on. */
    takePlaceOfAlice(place: number, reportedSessionId?: string): Promise<void>;
    /** The room's row of the input fingerprint, as a process from before reports reads it. */
    readFingerprintRow(): Promise<string | undefined>;
    readReports(): Promise<readonly StoredRtcDeadLinkReport[]>;
    readResults(): readonly RtcDeadLinkReportResult[];
}

export async function createDeadLinkRoomHarness(
    layouts: readonly RallarOverlayTopologySnapshot[],
    players: readonly DeadLinkRoomPlayer[] = PLAYERS
): Promise<DeadLinkRoomHarness> {
    const clock = { nowEpochMs: Date.now() };
    const harness = await createAuthorityHarness([...new Set(players.map((player) => player.principalId))]);
    harness.runtimeRepository.nowEpochMs = () => clock.nowEpochMs;
    const issueSession: DeadLinkRoomHarness['issueSession'] = async (principalId, session) => {
        const issued = authSession({ clientId: principalId, ...session, nowEpochMs: clock.nowEpochMs });
        await harness.authSessions.putSession({ ...issued, expiresAtEpochMs: clock.nowEpochMs + DEAD_LINK_SESSION_LIFETIME_MS });
    };
    for (const { principalId, sessionId } of players) {
        await issueSession(principalId, { sessionId, accessToken: `${sessionId}-token` });
    }
    await seedDeadLinkRoom({ groups: harness.repository, groupRef: DEAD_LINK_ROOM, players, nowEpochMs: clock.nowEpochMs });
    await seedLayouts(harness.runtimeRepository, layouts);
    let wakes = 0;
    const service = createReportService(harness, clock, () => {
        wakes += 1;
    });
    const begin = harness.database.begin;
    const planning = createDeadLinkRoomPlanning(harness, clock);
    return {
        harness,
        clock,
        issueSession,
        report: async ({ alSenderId, ...overrides }) => {
            const request = {
                groupRef: DEAD_LINK_ROOM,
                reporterSessionId: 'alice-session',
                reportedSessionId: 'bob-session',
                reportId: toReportId(1),
                ...overrides
            };
            const { key } = await service.enqueue({ request, alSenderId: alSenderId ?? request.reporterSessionId, traceId: 'trace-dead-link' });
            await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
            // A command that lost a race is due again only after a delay of the real clock.
            while (await harness.results.findByKey(key) === undefined) {
                await new Promise((resolve) => setTimeout(resolve, 1));
                await harness.reader.dequeueInbox(InboxQueueReader.INBOX_DEQUEUE_TYPES, createResilience());
            }
        },
        readPlanWork: () => [...harness.database.outboxEntries.values()].filter((entry) => entry.key.topicId === RTC_TOPOLOGY_OUTBOX_TOPIC),
        ...planning,
        leave: async (sessionId) => await writePresence(harness.repository, (sessions) => sessions.filter((session) => session.sessionId !== sessionId)),
        startLeaving: async (sessionId) => {
            await writePresenceOf(harness.repository, sessionId, (session) => ({ ...session, drainingAtEpochMs: clock.nowEpochMs }));
        },
        rejoin: async (sessionId, connectedAtEpochMs) => {
            await writePresenceOf(harness.repository, sessionId, (session) => ({
                ...session,
                generationId: `${session.generationId}-again`,
                generationVersion: connectedAtEpochMs,
                connectedAtEpochMs,
                lastHeartbeatAtEpochMs: connectedAtEpochMs
            }));
        },
        heartbeat: async (sessionId) => {
            await writePresenceOf(harness.repository, sessionId, (session) => ({
                ...session,
                lastHeartbeatAtEpochMs: clock.nowEpochMs,
                expiresAtEpochMs: clock.nowEpochMs + DEAD_LINK_SESSION_LIFETIME_MS
            }));
        },
        useKind: async (topologyKind) => {
            await new GroupTopologyConfigRepository(harness.runtimeRepository).commitConfig({
                groupRef: DEAD_LINK_ROOM,
                config: { topologyKind, degreeLimit: 3, treeMinSize: 6, meshMinSize: 16, meshParamK: 2 },
                version: 1,
                createdAtEpochMs: clock.nowEpochMs,
                updatedAtEpochMs: clock.nowEpochMs,
                updatedByPrincipalId: 'alice',
                requestId: 'dead-link-kind'
            }, null);
        },
        appointLeader: async (player) => await appointDeadLinkRoomLeader(harness.repository, DEAD_LINK_ROOM, player),
        setLifecycle: async (lifecycleState, replanning) => {
            const group = await harness.repository.findGroup(DEAD_LINK_ROOM);
            const policy = createDefaultGroupLifecyclePolicy();
            await harness.repository.putGroup({ ...group!, lifecycleState });
            await new GroupLifecyclePolicyRepository(harness.runtimeRepository).writePolicy(DEAD_LINK_ROOM, {
                ...policy,
                topology: { ...policy.topology, replanning }
            });
        },
        countWakes: () => wakes,
        beforeNextTransaction: (write) => {
            harness.database.begin = async (transact) => {
                harness.database.begin = begin;
                await write();
                return await begin(transact);
            };
        },
        takePlaceOfAlice: async (place, reportedSessionId = 'bob-session') => {
            await harness.runtimeRepository.upsert(computeRtcDeadLinkReportWrite(DEAD_LINK_ROOM, {
                place,
                reporterPrincipalId: 'alice',
                reporterSessionId: 'alice-second-session',
                reportedSessionId,
                reportId: toReportId(99),
                acceptedAtEpochMs: clock.nowEpochMs,
                endsAtEpochMs: clock.nowEpochMs + 150_000,
                reporterPresence: { generationId: 'alice-second-session-generation', generationVersion: clock.nowEpochMs - 1 },
                reportedPresence: { generationId: `${reportedSessionId}-generation`, generationVersion: clock.nowEpochMs - 1 },
                replaced: null
            }, null));
        },
        readFingerprintRow: async () => (await harness.runtimeRepository.findAllEntries(RTC_TOPOLOGY_INPUT_FINGERPRINTS_NAMESPACE))[0]?.value,
        readReports: async () => (await harness.runtimeRepository.findAllEntries(RTC_DEAD_LINK_REPORTS_NAMESPACE)).map(decodeStoredRtcDeadLinkReport),
        readResults: () => harness.results.allEntries().map((entry) => JSON.parse(entry.resource))
    };
}

async function writePresenceOf(
    repository: GroupStateRepository,
    sessionId: string,
    change: (session: GroupPresenceSession) => GroupPresenceSession
): Promise<void> {
    await writePresence(repository, (sessions) => sessions.map((session) => session.sessionId === sessionId ? change(session) : session));
}

/** Writes the room's presence summary, and the row of every session in it, as presence work does. */
async function writePresence(
    repository: GroupStateRepository,
    change: (sessions: readonly GroupPresenceSession[]) => readonly GroupPresenceSession[]
): Promise<void> {
    const summary = (await repository.readPresenceSummaryEntries(DEAD_LINK_ROOM)).current;
    if (summary === undefined) {
        throw new Error('Expected the room to have a presence summary');
    }
    const activeSessions = change(summary.value.activeSessions);
    for (const session of activeSessions) {
        await repository.putPresenceSession(session);
    }
    const activePrincipalIds = [...new Set(activeSessions.map((session) => session.principalId))].sort();
    await repository.updatePresenceSummary({
        ...summary.value,
        causalRevision: { ...summary.value.causalRevision, presenceRevision: summary.value.causalRevision.presenceRevision + 1 },
        activeSessions,
        activeSessionIds: activeSessions.map((session) => session.sessionId),
        activeSessionCount: activeSessions.length,
        activePrincipalIds,
        activePrincipalCount: activePrincipalIds.length
    }, summary.entry.revision);
}

function createReportService(harness: AuthorityHarness, clock: DeadLinkRoomHarness['clock'], wakeOwningQueue: () => void): RtcDeadLinkReportInboxService {
    return new RtcDeadLinkReportInboxService({
        inboxQueueReader: harness.reader,
        resourceInboxRepository: harness.queue,
        resourceInboxResultsRepository: harness.results,
        database: harness.database,
        groupStateService: harness.groupStateService,
        reports: createReportRepository(harness.runtimeRepository, harness.repository),
        nowEpochMs: () => clock.nowEpochMs
    }, {
        serviceId: 'rtc-dead-link-report-test',
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        timing: undefined,
        options: { nowEpochMs: () => clock.nowEpochMs },
        wakeOwningQueue
    });
}

type DeadLinkRoomPlanning = Pick<DeadLinkRoomHarness, 'runPlanWork' | 'runPlanWorkEntry' | 'readLayout' | 'readPlanRecords'>;

/** The planning of one server over the room's rows. */
export function createDeadLinkRoomPlanning(harness: AuthorityHarness, clock: DeadLinkRoomHarness['clock']): DeadLinkRoomPlanning {
    const { runtimeRepository, repository } = harness;
    const snapshots = new RtcTopologySnapshotRepository(runtimeRepository);
    const { planning } = createGroupTopologyRuntimeOwners({
        findGroupSnapshotByRef: async (ref) => await repository.readSnapshot(ref),
        readCurrentGroupSnapshot: async (ref) => await repository.readSnapshot(ref),
        readRttMeasurements: () => [],
        readDeadLinkReports: async (ref) => await readRtcDeadLinkReportsOfRoom(runtimeRepository, ref),
        readLifecyclePolicy: async (ref) => await repository.readLifecyclePolicy(ref),
        configRepository: new GroupTopologyConfigRepository(runtimeRepository),
        topologySnapshotRepository: snapshots,
        topologyService: new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => clock.nowEpochMs })
    });
    const handler = createRtcTopologyWorkHandler({
        nowEpochMs: () => clock.nowEpochMs,
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        outboxQueueReader: new OutboxQueueReader(harness.queue),
        database: harness.database,
        topologyPlanning: planning,
        executionRepository: new RtcTopologyExecutionRepository(runtimeRepository, undefined, () => clock.nowEpochMs)
    });
    const done = new Set<string>();
    const runPlanWorkEntry = async (entry: ResourceEntry): Promise<void> => {
        await harness.queue.enqueueIfAbsent({ ...entry, dequeueAudit: { ...entry.dequeueAudit, nextTs: undefined } });
        const reserved = await harness.queue.reserveEntries({
            typeIds: OutboxQueueReader.OUTBOX_DEQUEUE_TYPES,
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: 1
        });
        const [work] = reserved.values();
        await handler.onMessage(decodePersistedALMessage(work.resource), work);
        done.add(entry.key.resourceId);
    };
    return {
        runPlanWorkEntry,
        runPlanWork: async () => {
            for (const entry of [...harness.database.outboxEntries.values()]) {
                const dueAtEpochMs = entry.dequeueAudit.nextTs?.epochMilliseconds ?? 0;
                if (entry.key.topicId === RTC_TOPOLOGY_OUTBOX_TOPIC && !done.has(entry.key.resourceId) && dueAtEpochMs <= clock.nowEpochMs) {
                    await runPlanWorkEntry(entry);
                }
            }
        },
        readLayout: async () => {
            const layout = await snapshots.findSnapshot(DEAD_LINK_ROOM);
            if (layout === undefined) {
                throw new Error('Expected the room to have a layout');
            }
            return layout;
        },
        readPlanRecords: async () =>
            (await runtimeRepository.findAllEntries(RTC_TOPOLOGY_PUBLICATIONS_NAMESPACE))
                .map((entry) => JSON.parse(entry.value))
                .toSorted((left, right) => left.overlayVersion - right.overlayVersion)
                .filter((publication) => !publication.workId.startsWith('work-'))
                .map((publication) => publication.plan)
    };
}
