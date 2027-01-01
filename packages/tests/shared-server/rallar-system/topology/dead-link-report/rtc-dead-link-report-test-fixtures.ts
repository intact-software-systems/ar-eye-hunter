import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { RtcDeadLinkReportRepository } from '@shared-server/rallar-system/topology/dead-link-report/rtc-dead-link-report-repository.ts';
import { RtcTopologySnapshotRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import { RTC_TOPOLOGY_PUBLICATIONS_NAMESPACE } from '@shared-server/rallar-system/topology/publication/rtc-topology-publication-repository-contracts.ts';
import { RtcTopologyPublicationRepository } from '@shared-server/rallar-system/topology/publication/rtc-topology-publication-repository.ts';
import type { RuntimeStateRepositoryLike } from '@shared-server/runtime-state/runtime-state-repository.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';
import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';

import { createTestGroup } from '../../../../create-test-group.ts';
import { createPrincipalAuditStamp, createPublication, createTopologySnapshot } from '../rtc-topology-repository-test-fixtures.ts';

const ROOM_NAME = 'Dead-link room';
const PRESENCE_LIFETIME_MS = 3_600_000;
/** The room's own revision, so that a plan of it may replace a seeded layout. */
const SEEDED_CAUSAL_REVISION = { groupRevision: 1, presenceRevision: 1 };

export interface DeadLinkRoomPlayer {
    readonly principalId: string;
    readonly sessionId: string;
}

interface SeedDeadLinkRoomInput {
    readonly groups: GroupStateRepository;
    readonly groupRef: GroupRef;
    readonly players: readonly DeadLinkRoomPlayer[];
    readonly nowEpochMs: number;
}

/** The id a page would draw for its report, the same for the same ordinal. */
export function toReportId(ordinal: number): string {
    return `dead-link-report-${String(ordinal).padStart(4, '0')}`;
}

/** A room in which every player is live. */
export async function seedDeadLinkRoom(input: SeedDeadLinkRoomInput): Promise<void> {
    const { groups, groupRef, players, nowEpochMs } = input;
    const audit = createPrincipalAuditStamp(nowEpochMs - 1, players[0].principalId);
    const principalIds = [...new Set(players.map((player) => player.principalId))].sort();
    await groups.putGroup(createTestGroup({
        ...groupRef,
        displayName: ROOM_NAME,
        snapshotVersion: 1,
        metadataVersion: 1,
        rosterVersion: 1,
        presenceVersion: 1,
        activeMemberCount: principalIds.length,
        ownerPrincipalId: principalIds[0],
        created: audit,
        updated: audit
    }));
    for (const principalId of principalIds) {
        await groups.putMember({
            ...groupRef,
            principalId,
            role: principalId === principalIds[0] ? 'owner' : 'member',
            status: 'active',
            invitedByPrincipalId: null,
            invitationExpiresAtEpochMs: null,
            left: null,
            removed: null,
            banned: null,
            joined: audit,
            updated: audit
        });
    }
    const activeSessions = players
        .map((player) => createLivePresence(groupRef, player, nowEpochMs))
        .toSorted((left, right) => left.sessionId.localeCompare(right.sessionId));
    for (const session of activeSessions) {
        await groups.putPresenceSession(session);
    }
    await groups.insertPresenceSummary({
        ...groupRef,
        causalRevision: SEEDED_CAUSAL_REVISION,
        activePrincipalIds: principalIds,
        activeSessionIds: activeSessions.map((session) => session.sessionId),
        activeSessions,
        activePrincipalCount: principalIds.length,
        activeSessionCount: activeSessions.length,
        computedAtEpochMs: nowEpochMs
    });
}

/** Writes the room's presence summary, and the row of every session in it, as presence work does. */
export async function writeRoomPresence(
    repository: GroupStateRepository,
    groupRef: GroupRef,
    change: (sessions: readonly GroupPresenceSession[]) => readonly GroupPresenceSession[]
): Promise<void> {
    const summary = (await repository.readPresenceSummaryEntries(groupRef)).current;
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

/** The session leads the room from now on, so its tree is built around it once no report counts. */
export async function appointDeadLinkRoomLeader(
    groups: GroupStateRepository,
    groupRef: GroupRef,
    { principalId, sessionId }: DeadLinkRoomPlayer
): Promise<void> {
    const group = await groups.findGroup(groupRef);
    if (group === undefined) {
        throw new Error('Expected the room to be seeded');
    }
    const appointment = createRallarGroupDirectorAppointment({ session: { clientId: principalId, sessionId }, now: 1 });
    await groups.putGroup({ ...group, metadata: mergeRallarGroupDirectorMetadata(group.metadata, appointment) });
}

/** A layout in which every listed pair are neighbours. */
export function createLayout(
    groupRef: GroupRef,
    version: number,
    pairs: readonly (readonly [string, string])[]
): RallarOverlayTopologySnapshot {
    const activeSessionIds = [...new Set(pairs.flat())].sort();
    return {
        ...createTopologySnapshot(groupRef, version),
        sourceGroupStateCausalRevision: SEEDED_CAUSAL_REVISION,
        name: ROOM_NAME,
        topology: 'star',
        activeSessionIds,
        nextHopsBySessionId: Object.fromEntries(activeSessionIds.map((sessionId) => [
            sessionId,
            pairs.filter((pair) => pair.includes(sessionId))
                .map(([left, right]) => left === sessionId ? right : left)
                .sort()
        ]))
    };
}

/** The same layout as a tree, the kind that follows dead-link reports. */
export function toTreeLayout(layout: RallarOverlayTopologySnapshot, degreeLimit: number): RallarOverlayTopologySnapshot {
    return { ...layout, topology: 'tree', degreeLimit };
}

/** Publishes each layout and stores the last as the planned one, as planning does. */
export async function seedLayouts(
    repository: RuntimeStateRepositoryLike,
    layouts: readonly RallarOverlayTopologySnapshot[]
): Promise<void> {
    const publications = new RtcTopologyPublicationRepository(repository);
    const snapshots = new RtcTopologySnapshotRepository(repository);
    for (const layout of layouts) {
        const publication = {
            ...createPublication(layout, `work-${layout.version}`),
            createdAtEpochMs: layout.version,
            expiresAtEpochMs: Date.now() + PRESENCE_LIFETIME_MS
        };
        await repository.upsert({
            namespace: RTC_TOPOLOGY_PUBLICATIONS_NAMESPACE,
            key: publications.publicationKey(layout.groupRef, publication.publicationId),
            value: JSON.stringify(publication),
            expireAtTimestamp: publication.expiresAtEpochMs
        });
        await snapshots.observeSnapshot(layout);
    }
}

export function createReportRepository(
    runtimeStateRepository: RuntimeStateRepositoryLike,
    groupStateRepository: GroupStateRepository
): RtcDeadLinkReportRepository {
    return new RtcDeadLinkReportRepository({
        runtimeStateRepository,
        groupStateRepository,
        topologySnapshotRepository: new RtcTopologySnapshotRepository(runtimeStateRepository),
        topologyPublicationRepository: new RtcTopologyPublicationRepository(runtimeStateRepository)
    });
}

function createLivePresence(
    groupRef: GroupRef,
    { principalId, sessionId }: DeadLinkRoomPlayer,
    nowEpochMs: number
): GroupPresenceSession {
    return {
        ...groupRef,
        sessionId,
        principalId,
        generationId: `${sessionId}-generation`,
        connectionGenerationId: `${sessionId}-ws-generation`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: nowEpochMs - 1,
        connectedAtEpochMs: nowEpochMs - 1,
        lastHeartbeatAtEpochMs: nowEpochMs - 1,
        expiresAtEpochMs: nowEpochMs + PRESENCE_LIFETIME_MS,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}
