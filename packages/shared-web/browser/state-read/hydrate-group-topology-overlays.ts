import type { OverlayInfo } from '@shared/api/api-config.ts';
import { isSameGroupRef, toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { validateAuthoritativeOverlayTopologySnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { GroupTopologyManagementView } from '@shared/api/graph-topology-management-types.ts';
import { isGroupActive, isSessionInGroup } from '@shared/api/group-client-views.ts';
import { toGroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { toOverlayInfoForSession, type RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { validateRallarGroupRef } from '@shared/api/rallar-validation.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import * as overlaysRepository from '@shared/repository/overlays-repository.ts';
import {
    compareOverlayLayoutIdentity,
    toOverlayLayoutIdentity
} from '@shared/repository/to-overlay-layout-identity.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';

import type { ApiRequestOptions } from '../api/send-api-http-request.ts';
import { readStateGroupTopology } from '../rtc/rtc-topology-http-api.ts';
import { emitBrowserStateReadDiagnostic } from './diagnostics.ts';

export interface HydrateGroupTopologyOverlaysInput {
    readonly groupSnapshots: readonly GroupSnapshot[];
    readonly sessionId: string;
    readonly webRtcGroupManager: Pick<WebRtcGroupManager, 'notifyOverlayTopologyChanged'>;
    readonly scope: StateScope;
    readonly apiRequest: ApiRequestOptions;
}

export type GroupTopologyReadThroughOutcome =
    | 'adopted'
    | 'no-overlay'
    | 'revision-conflict'
    | 'read-failed';

export interface GroupTopologyReadThrough {
    readonly groupId: string;
    readonly outcome: GroupTopologyReadThroughOutcome;
}

export async function hydrateGroupTopologyOverlays(
    input: HydrateGroupTopologyOverlaysInput
): Promise<readonly GroupTopologyReadThrough[]> {
    const joinedGroups = input.groupSnapshots.filter((snapshot) =>
        snapshot.activeSessions.some((session) => session.sessionId === input.sessionId)
    );
    return await Promise.all(
        joinedGroups.map((snapshot) => readThroughGroupTopology(snapshot, input))
    );
}

async function readThroughGroupTopology(
    groupSnapshot: GroupSnapshot,
    input: HydrateGroupTopologyOverlaysInput
): Promise<GroupTopologyReadThrough> {
    const groupId = groupSnapshot.group.groupId;
    const startedAtMs = Date.now();
    let outcome: GroupTopologyReadThroughOutcome;
    try {
        outcome = await adoptGroupTopology(groupSnapshot, input);
    }
    catch (error) {
        // Read-through is best-effort anti-entropy: WS relay stays the correctness
        // baseline, so a failed pull must not break connect or reconnect.
        outcome = 'read-failed';
        console.warn(
            `Group topology read-through ${outcome} for group ${groupId}`,
            toError(error)
        );
    }
    return emitReadThroughOutcome(groupId, outcome, startedAtMs);
}

async function adoptGroupTopology(
    groupSnapshot: GroupSnapshot,
    input: HydrateGroupTopologyOverlaysInput
): Promise<GroupTopologyReadThroughOutcome> {
    const groupId = groupSnapshot.group.groupId;
    const observedGroup = groupStateSnapshotsRepository.findGroupStateSnapshotByRef(groupSnapshot.group);
    const observations = readCurrentTopologyRoleObservations(toScopedOverlayId(groupSnapshot.group));
    const view = decodeGroupTopologyManagementView(
        await readStateGroupTopology(groupId, input.scope, input.apiRequest),
        groupId,
        input.scope
    );
    const latestGroup = groupStateSnapshotsRepository.findGroupStateSnapshotByRef(groupSnapshot.group);
    if (!latestGroup || !isGroupActive(latestGroup) || !isSessionInGroup(latestGroup, input.sessionId)) {
        return 'no-overlay';
    }
    if (latestGroup !== observedGroup) {
        return 'revision-conflict';
    }

    const hydration = hydrateCurrentTopologyRoles({
        view,
        room: latestGroup,
        sessionId: input.sessionId,
        observations
    });
    await Promise.all([
        overlaysRepository.waitForPlannedOverlayChangesIdle(),
        overlaysRepository.waitForAcceptedOverlayChangesIdle()
    ]);
    if (hydration.changed) {
        await input.webRtcGroupManager.notifyOverlayTopologyChanged();
    }
    return hydration.conflicted
        ? 'revision-conflict'
        : view.snapshot === null && view.acceptedSnapshot === null
        ? 'no-overlay'
        : 'adopted';
}

function emitReadThroughOutcome(
    groupId: string,
    outcome: GroupTopologyReadThroughOutcome,
    startedAtMs: number
): GroupTopologyReadThrough {
    emitBrowserStateReadDiagnostic({
        name: 'rallar.browser.state-read',
        feature: 'group',
        operation: 'topology-read-through',
        result: outcome,
        durationMs: Date.now() - startedAtMs
    });
    return { groupId, outcome };
}

interface DecodedGroupTopologyView {
    readonly overlayId: string;
    readonly snapshot: RallarOverlayTopologySnapshot | null;
    readonly acceptedSnapshot: RallarOverlayTopologySnapshot | null;
}

interface CurrentTopologyRoleObservations {
    readonly overlayId: string;
    readonly planned: OverlayInfo | undefined;
    readonly accepted: OverlayInfo | undefined;
}

interface DecodeTopologyRoleSnapshotInput {
    readonly value: RallarOverlayTopologySnapshot | null;
    readonly groupRef: GroupRef;
    readonly overlayId: string;
    readonly role: 'snapshot' | 'acceptedSnapshot';
}

interface CurrentTopologyRoleHydration {
    readonly changed: boolean;
    readonly conflicted: boolean;
}

interface HydrateCurrentTopologyRolesInput {
    readonly view: DecodedGroupTopologyView;
    readonly room: GroupSnapshot;
    readonly sessionId: string;
    readonly observations: CurrentTopologyRoleObservations;
}

function hydrateCurrentTopologyRoles(
    { view, room, sessionId, observations }: HydrateCurrentTopologyRolesInput
): CurrentTopologyRoleHydration {
    const current = readCurrentTopologyRoleObservations(view.overlayId);
    const isPlannedUnchanged = current.planned === observations.planned;
    const awaitsRoomState = isAcceptedLayoutAwaitingRoomState(view.acceptedSnapshot, room);
    const removed = removeAbsentTopologyRoles(view, observations, awaitsRoomState);
    const setPlanned = isPlannedUnchanged
        ? overlaysRepository.setCurrentPlannedServerOverlayById
        : overlaysRepository.setPlannedOverlayById;
    const setAccepted = awaitsRoomState ? setPlanned : overlaysRepository.setCurrentAcceptedServerOverlayById;
    const acceptedOutcome = view.acceptedSnapshot === null
        ? undefined
        : current.accepted !== observations.accepted
        ? 'incomparable-conflict'
        : setAccepted(view.overlayId, toOverlayInfoForSession(view.acceptedSnapshot, sessionId));
    // Set after an awaited accepted layout: a planned one that overtakes it keeps it for the room state to name.
    const plannedOutcome = view.snapshot === null
        ? undefined
        : !isPlannedUnchanged
        ? 'incomparable-conflict'
        : setPlanned(view.overlayId, toOverlayInfoForSession(view.snapshot, sessionId));

    return {
        changed: (plannedOutcome !== undefined && overlaysRepository.didOverlayAdoptionChange(plannedOutcome)) ||
            (acceptedOutcome !== undefined && overlaysRepository.didOverlayAdoptionChange(acceptedOutcome)) ||
            removed,
        conflicted: plannedOutcome === 'incomparable-conflict' ||
            acceptedOutcome === 'incomparable-conflict'
    };
}

/**
 * Whether the accepted layout the server states is ahead of the one the room state names, or incomparable with it. A
 * session routes only over the layout its room state names, or over the one that layout replaced while it is missing: the
 * stated one leaves the accepted slot as it is and waits as planned until the room state names it.
 */
function isAcceptedLayoutAwaitingRoomState(
    accepted: RallarOverlayTopologySnapshot | null,
    room: GroupSnapshot
): boolean {
    const named = room.group.acceptedLayoutIdentity;
    if (accepted === null || named === null) {
        return false;
    }
    const order = compareOverlayLayoutIdentity(toGroupLayoutIdentity(accepted), named);
    return order === 'dominates' || order === 'incomparable';
}

/**
 * Removes each role the view no longer names, unless it changed since it was observed; both roles are tried. While an
 * accepted layout awaits the room state in the planned role, only a plan ahead of it is removed: an earlier one can
 * still be named.
 */
function removeAbsentTopologyRoles(
    view: DecodedGroupTopologyView,
    observations: CurrentTopologyRoleObservations,
    awaitsRoomState: boolean
): boolean {
    const isPlanWithdrawn = view.snapshot === null &&
        (!awaitsRoomState || isPlanAheadOf(observations.planned, view.acceptedSnapshot));
    const removedPlanned = isPlanWithdrawn &&
        overlaysRepository.removePlannedOverlayByIdIfUnchanged(observations.overlayId, observations.planned);
    const removedAccepted = view.acceptedSnapshot === null &&
        overlaysRepository.removeAcceptedOverlayByIdIfUnchanged(observations.overlayId, observations.accepted);
    return removedPlanned || removedAccepted;
}

function isPlanAheadOf(planned: OverlayInfo | undefined, accepted: RallarOverlayTopologySnapshot | null): boolean {
    return planned !== undefined && accepted !== null &&
        compareOverlayLayoutIdentity(toOverlayLayoutIdentity(planned), toGroupLayoutIdentity(accepted)) === 'dominates';
}

function readCurrentTopologyRoleObservations(
    overlayId: string
): CurrentTopologyRoleObservations {
    return {
        overlayId,
        planned: overlaysRepository.readablePlannedOverlayCache().read(overlayId),
        accepted: overlaysRepository.readableAcceptedOverlayCache().read(overlayId)
    };
}

function decodeGroupTopologyManagementView(
    value: GroupTopologyManagementView,
    requestedGroupId: string,
    scope: StateScope
): DecodedGroupTopologyView {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new TypeError('Group topology view must be an object');
    }
    const groupRefValidation = validateRallarGroupRef(
        value.groupRef,
        'GroupTopologyManagementView.groupRef'
    );
    if (!groupRefValidation.ok) {
        throw new TypeError(groupRefValidation.errors.join('; '));
    }
    const groupRef = value.groupRef;
    const requestedGroupRef: GroupRef = {
        applicationId: scope.applicationId,
        workspaceId: scope.workspaceId,
        groupId: requestedGroupId
    };
    if (!isSameGroupRef(groupRef, requestedGroupRef)) {
        throw new TypeError('Group topology view groupRef differs from the requested group');
    }
    const overlayId = toScopedOverlayId(requestedGroupRef);
    if (value.overlayId !== overlayId) {
        throw new TypeError('Group topology view overlayId is not canonical for the requested group');
    }

    return { overlayId, ...decodeTopologyRoleSnapshots(value, groupRef, overlayId) };
}

function decodeTopologyRoleSnapshots(
    value: GroupTopologyManagementView,
    groupRef: GroupRef,
    overlayId: string
): Pick<DecodedGroupTopologyView, 'snapshot' | 'acceptedSnapshot'> {
    return {
        snapshot: decodeTopologyRoleSnapshot({
            value: value.snapshot,
            groupRef,
            overlayId,
            role: 'snapshot'
        }),
        acceptedSnapshot: decodeTopologyRoleSnapshot({
            value: value.acceptedSnapshot,
            groupRef,
            overlayId,
            role: 'acceptedSnapshot'
        })
    };
}

function decodeTopologyRoleSnapshot(
    input: DecodeTopologyRoleSnapshotInput
): RallarOverlayTopologySnapshot | null {
    if (input.value === null) {
        return null;
    }
    validateAuthoritativeOverlayTopologySnapshot(input.value, input.groupRef);
    if (
        input.value.overlayId !== input.overlayId ||
        !isSameGroupRef(input.value.groupRef, input.groupRef)
    ) {
        throw new TypeError(
            `Group topology view ${input.role} identity differs from its outer view`
        );
    }
    return input.value;
}
