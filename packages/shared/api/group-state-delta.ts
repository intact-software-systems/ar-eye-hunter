import {
    validateAuthoritativeActiveGroupSession,
    validateAuthoritativeGroupEvent
} from './authoritative-state-validation.ts';
import {
    causalRevision,
    decodeAuthoritativeGroup,
    decodeAuthoritativeGroupMember,
    sameGroupRef
} from './authoritative-state/group-fields.ts';
import {
    decodeArray,
    decodeRecord,
    decodeStringArray,
    exact,
    fail,
    nonNegativeInteger,
    type WireObject,
    type WireValue
} from './authoritative-state/wire-fields.ts';
import { compareGroupCausalRevision } from './group-client-views.ts';
import {
    comparePublicationGrantPrincipalIds,
    decodeGroupPublicationGrantList,
    type GroupPublicationGrant
} from './group-publication/group-publication-grants.ts';
import {
    type Group,
    type GroupEvent,
    type GroupMember,
    type GroupPresenceSession,
    type GroupRef,
    type GroupStateCausalRevision
} from './group-types.ts';
import { formatRallarValidation } from './rallar-validation.ts';
import { assertRoomGuestManager } from './room-guests/invitation.ts';
import type { StateScope } from './state-types.ts';

/**
 * The `group-state.event` WS row payload under delta dissemination. It wraps
 * the durable GroupEvent with the resulting-state slice a browser needs to
 * reapply the transition onto a cached snapshot whose revision equals
 * `predecessorCausalRevision`. `resultingCausalRevision` is the snapshot the
 * expansion read. An envelope claims the write from its predecessor only when
 * it carries that range, which only the first envelope of an expansion's batch
 * can. It is write-nothing
 * (`predecessorCausalRevision === resultingCausalRevision`) for every later
 * envelope of a batch, for a summary no-op, and for a batch that does not
 * cover the snapshot: a group revision after the predecessor's that no event
 * of the batch wrote, or an active session another principal changed. A
 * consumer behind a write-nothing envelope pulls the snapshot.
 * `activeSessionIds` is always the complete resulting identity set because
 * snapshot assembly TTL-filters sessions beyond the mutation's own slice.
 * `audienceSessionIds` is the persisted immutable delivery audience computed
 * at write time; delivery intersects it with locally open connections only.
 */
export interface GroupStateDeltaEnvelope {
    readonly event: GroupEvent;
    readonly predecessorCausalRevision: GroupStateCausalRevision;
    readonly resultingCausalRevision: GroupStateCausalRevision;
    readonly members: readonly GroupMember[];
    readonly removedMemberPrincipalIds: readonly string[];
    readonly sessions: readonly GroupPresenceSession[];
    readonly removedSessionIds: readonly string[];
    readonly activeSessionIds: readonly string[];
    readonly group: Group;
    readonly memberCount: number;
    readonly onlineMemberCount: number;
    readonly audienceSessionIds: readonly string[];
    /** The resulting rows of the principals the slice's events wrote that still hold one, in principal order. */
    readonly publicationGrants: readonly GroupPublicationGrant[];
    /** The principals the slice's events wrote that hold no row in the resulting snapshot. */
    readonly removedPublicationGrantPrincipalIds: readonly string[];
}

const ENVELOPE_KEYS = [
    'event',
    'predecessorCausalRevision',
    'resultingCausalRevision',
    'members',
    'removedMemberPrincipalIds',
    'sessions',
    'removedSessionIds',
    'activeSessionIds',
    'group',
    'memberCount',
    'onlineMemberCount',
    'audienceSessionIds',
    'publicationGrants',
    'removedPublicationGrantPrincipalIds'
];

export function validateGroupStateDeltaEnvelope(
    value: unknown,
    expected?: StateScope & Readonly<{ groupId?: string; }>
): asserts value is GroupStateDeltaEnvelope {
    const envelope = decodeRecord(value, 'GroupStateDeltaEnvelope');
    exact(envelope, ENVELOPE_KEYS, 'GroupStateDeltaEnvelope');
    validateAuthoritativeGroupEvent(envelope.event, expected);
    const ref = {
        applicationId: envelope.event.applicationId,
        workspaceId: envelope.event.workspaceId,
        groupId: envelope.event.groupId
    };
    const predecessor = causalRevision(
        envelope.predecessorCausalRevision,
        'GroupStateDeltaEnvelope.predecessorCausalRevision'
    );
    const resulting = causalRevision(
        envelope.resultingCausalRevision,
        'GroupStateDeltaEnvelope.resultingCausalRevision'
    );
    const comparison = compareGroupCausalRevision(resulting, predecessor);
    if (comparison !== 'equal' && comparison !== 'dominates') {
        fail('GroupStateDeltaEnvelope resulting revision does not follow its predecessor');
    }
    const label = 'GroupStateDeltaEnvelope.group';
    const { group } = decodeAuthoritativeGroup(envelope.group, resulting, label);
    sameGroupRef(group, ref, label);
    assertDeltaMembers(envelope, ref, group);
    assertDeltaPublicationGrants(envelope, ref);
    const activeSessionIds = decodeDeltaSessionIdentitySets(envelope, ref);
    nonNegativeInteger(envelope.memberCount, 'GroupStateDeltaEnvelope.memberCount');
    nonNegativeInteger(envelope.onlineMemberCount, 'GroupStateDeltaEnvelope.onlineMemberCount');
    if (
        envelope.memberCount !== group.activeMemberCount ||
        envelope.onlineMemberCount > envelope.memberCount ||
        envelope.onlineMemberCount > activeSessionIds.size ||
        activeSessionIds.size > 0 !== envelope.onlineMemberCount > 0
    ) {
        fail('GroupStateDeltaEnvelope aggregate counts are inconsistent');
    }
    if (group.status !== 'active' && activeSessionIds.size !== 0) {
        fail('GroupStateDeltaEnvelope inactive group has active sessions');
    }
}

function assertDeltaMembers(
    envelope: WireObject,
    ref: GroupRef,
    group: WireObject
): void {
    const members = decodeArray(envelope.members, 'GroupStateDeltaEnvelope.members');
    const memberPrincipalIds = new Set<string>();
    for (const item of members) {
        const member = decodeAuthoritativeGroupMember(item, ref, 'GroupStateDeltaEnvelope.member');
        const { principalId } = member;
        assertRoomGuestManager(member, group);
        if (memberPrincipalIds.has(principalId)) {
            fail('GroupStateDeltaEnvelope has duplicate members');
        }
        memberPrincipalIds.add(principalId);
    }
    const removed = uniqueStringArray(
        envelope.removedMemberPrincipalIds,
        'GroupStateDeltaEnvelope.removedMemberPrincipalIds'
    );
    for (const principalId of removed) {
        if (memberPrincipalIds.has(principalId)) {
            fail('GroupStateDeltaEnvelope removed member is also carried as a member');
        }
    }
}

function assertDeltaPublicationGrants(
    envelope: WireObject,
    ref: GroupRef
): void {
    const grants = decodeGroupPublicationGrantList(envelope.publicationGrants, ref).fold(
        (issues) => fail(`GroupStateDeltaEnvelope.publicationGrants is invalid: ${formatRallarValidation(issues)}`),
        (decoded) => decoded
    );
    const removed = uniqueStringArray(
        envelope.removedPublicationGrantPrincipalIds,
        'GroupStateDeltaEnvelope.removedPublicationGrantPrincipalIds'
    );
    if (
        removed.slice(1).some((principalId, index) =>
            comparePublicationGrantPrincipalIds(removed[index], principalId) >= 0
        )
    ) {
        fail('GroupStateDeltaEnvelope.removedPublicationGrantPrincipalIds must be in ascending principalId order');
    }
    const granted = new Set(grants.map((grant) => grant.principalId));
    if (removed.some((principalId) => granted.has(principalId))) {
        fail('GroupStateDeltaEnvelope removed publication grant principal is also carried as a grant');
    }
}

function decodeDeltaSessionIdentitySets(
    envelope: WireObject,
    ref: GroupRef
): ReadonlySet<string> {
    const activeSessionIds = new Set(
        uniqueStringArray(envelope.activeSessionIds, 'GroupStateDeltaEnvelope.activeSessionIds')
    );
    const sessions = decodeArray(envelope.sessions, 'GroupStateDeltaEnvelope.sessions');
    const sessionIds = new Set<string>();
    for (const item of sessions) {
        const { sessionId } = validateAuthoritativeActiveGroupSession(item, ref, 'GroupStateDeltaEnvelope.session');
        if (sessionIds.has(sessionId)) {
            fail('GroupStateDeltaEnvelope has duplicate sessions');
        }
        if (!activeSessionIds.has(sessionId)) {
            fail('GroupStateDeltaEnvelope session is outside the active identity set');
        }
        sessionIds.add(sessionId);
    }
    const removedSessionIds = uniqueStringArray(
        envelope.removedSessionIds,
        'GroupStateDeltaEnvelope.removedSessionIds'
    );
    for (const sessionId of removedSessionIds) {
        if (activeSessionIds.has(sessionId)) {
            fail('GroupStateDeltaEnvelope removed session is still in the active identity set');
        }
    }
    uniqueStringArray(envelope.audienceSessionIds, 'GroupStateDeltaEnvelope.audienceSessionIds');
    return activeSessionIds;
}

function uniqueStringArray(value: WireValue, label: string): readonly string[] {
    const strings = decodeStringArray(value, label);
    if (new Set(strings).size !== strings.length) {
        fail(`${label} has duplicate entries`);
    }
    return strings;
}
