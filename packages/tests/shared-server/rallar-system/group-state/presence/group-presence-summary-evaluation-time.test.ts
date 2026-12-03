import { computeGroupMutation } from '@shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { groupStateMemberStorageKey } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-storage-key.ts';
import {
    groupStatePresenceAdmissionStorageKey,
    groupStatePresenceSessionStorageKey,
    groupStatePresenceSummaryStorageKey
} from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { groupStatePublicationGrantStorageKey } from '@shared-server/rallar-system/group-state/persistence/publication/group-publication-grant-storage-key.ts';
import { assertGroupPresenceSummaryRead } from '@shared-server/rallar-system/group-state/presence/assert-group-presence-summary-read.ts';
import {
    computeGroupPresenceSummary,
    validateGroupPresenceSummary,
    type GroupPresenceSummaryRead
} from '@shared-server/rallar-system/group-state/presence/compute-group-presence-summary.ts';
import type { Group, GroupMember, GroupPresenceAdmission, GroupPresenceSession, GroupPresenceSummary, GroupRef } from '@shared/api/group-types.ts';
import { describe, expect, it } from 'vitest';
import { createTestGroup } from '../../../../create-test-group.ts';
import { RFC_7517_PUBLICATION_KEY } from '../../../../shared/api/group-presence/group-presence-publication-key-fixtures.ts';
import { createMutationCommand, createMutationFacts, createMutationRead, rekey } from '../group-state-concurrency-test-fixtures.ts';
import { groupRef, presenceFor } from '../mutation/group-mutation-test-runtime.ts';

const REF: GroupRef = {
    applicationId: 'summary-app',
    workspaceId: 'summary-workspace',
    groupId: 'summary-group'
};

interface ExpiryCrossingPresence {
    readonly admission: GroupPresenceAdmission;
    readonly session: GroupPresenceSession;
}

describe('group presence summary evaluation time', () => {
    it('preserves the presence revision when only the group revision advances', () => {
        const current = createExpiryCrossingRead();
        const group = {
            ...current.group.value,
            snapshotVersion: current.group.value.snapshotVersion + 1
        };
        const read = {
            ...current,
            group: stored(groupStateGroupStorageKey(REF), group)
        };

        expect(computeGroupPresenceSummary({
            ref: REF,
            read,
            nowEpochMs: 2_000
        })).toMatchObject({
            outcome: 'write',
            summary: {
                causalRevision: {
                    groupRevision: 2,
                    presenceRevision: 1
                },
                activeSessionIds: []
            }
        });
    });

    it('preserves the presence revision when only active-session lease fields change', () => {
        const read = createActivePresenceRead();
        if (!read.current) {
            throw new Error('Expected an active presence summary');
        }
        const current = read.current.value;
        const leaseShifted = {
            ...current,
            activeSessions: current.activeSessions.map((session) => ({
                ...session,
                lastHeartbeatAtEpochMs: session.lastHeartbeatAtEpochMs - 100,
                expiresAtEpochMs: session.expiresAtEpochMs - 100
            }))
        };

        expect(computeGroupPresenceSummary({
            ref: REF,
            read: {
                ...read,
                group: stored(groupStateGroupStorageKey(REF), {
                    ...read.group.value,
                    snapshotVersion: 2
                }),
                current: stored(groupStatePresenceSummaryStorageKey(REF), leaseShifted)
            },
            nowEpochMs: 1_200
        })).toMatchObject({
            outcome: 'write',
            summary: {
                causalRevision: {
                    groupRevision: 2,
                    presenceRevision: 1
                }
            }
        });
    });

    it('advances the presence revision when canonical active-session content changes', () => {
        const read = createActivePresenceRead();
        if (!read.current) {
            throw new Error('Expected an active presence summary');
        }
        const current = read.current.value;
        const divergent = {
            ...current,
            activeSessions: current.activeSessions.map((session) => ({
                ...session,
                generationId: 'superseded-generation'
            }))
        };

        expect(computeGroupPresenceSummary({
            ref: REF,
            read: {
                ...read,
                group: stored(groupStateGroupStorageKey(REF), {
                    ...read.group.value,
                    snapshotVersion: 2
                }),
                current: stored(groupStatePresenceSummaryStorageKey(REF), divergent)
            },
            nowEpochMs: 1_200
        })).toMatchObject({
            outcome: 'write',
            summary: {
                causalRevision: {
                    groupRevision: 2,
                    presenceRevision: 2
                }
            }
        });
    });

    it('advances the presence revision when only a session\'s publication key changes, at the same group revision', () => {
        const read = createActivePresenceRead();
        if (!read.current) {
            throw new Error('Expected an active presence summary');
        }
        const current = read.current.value;
        const keyed = {
            ...current,
            activeSessions: current.activeSessions.map((session) => ({
                ...session,
                publicationKey: RFC_7517_PUBLICATION_KEY
            }))
        };

        expect(computeGroupPresenceSummary({
            ref: REF,
            read: { ...read, current: stored(groupStatePresenceSummaryStorageKey(REF), keyed) },
            nowEpochMs: 1_200
        })).toMatchObject({
            outcome: 'write',
            summary: {
                causalRevision: {
                    groupRevision: current.causalRevision.groupRevision,
                    presenceRevision: current.causalRevision.presenceRevision + 1
                },
                activeSessions: current.activeSessions.map(() => expect.objectContaining({ publicationKey: null }))
            }
        });
    });

    it('advances the presence revision as a topology input change when only a session\'s drain mark changes', () => {
        const read = createActivePresenceRead();
        if (!read.current) {
            throw new Error('Expected an active presence summary');
        }
        const current = read.current.value;
        const draining = {
            ...read,
            presenceSessions: read.presenceSessions.map((entry) => ({
                ...entry,
                value: { ...entry.value, drainingAtEpochMs: 1_100 }
            }))
        };

        expect(computeGroupPresenceSummary({ ref: REF, read: draining, nowEpochMs: 1_200 })).toMatchObject({
            outcome: 'write',
            publicationKeysOnly: false,
            summary: {
                causalRevision: {
                    groupRevision: current.causalRevision.groupRevision,
                    presenceRevision: current.causalRevision.presenceRevision + 1
                },
                activeSessions: current.activeSessions.map(() => expect.objectContaining({ drainingAtEpochMs: 1_100 }))
            }
        });
    });

    it('validates an expiry-crossing no-op at the compute observation time', () => {
        const read = createExpiryCrossingRead();
        const computed = computeGroupPresenceSummary({
            ref: REF,
            read,
            nowEpochMs: 2_000
        });

        expect(computed).toEqual({
            outcome: 'no-op',
            evaluatedAtEpochMs: 2_000,
            summary: read.current?.value
        });
        expect(validateGroupPresenceSummary({
            ref: REF,
            read,
            nowEpochMs: 2_000,
            computed
        })).toEqual([]);
    });

    it('rebases stale presence-summary reads and validates dominating writes', () => {
        const storedGroup = createMutationRead().group!;
        const groupValue = { ...storedGroup.value, displayName: 'After' };
        const group = {
            ...storedGroup,
            value: groupValue,
            entry: { ...storedGroup.entry, value: JSON.stringify(groupValue), revision: 40 }
        };
        const noOp = computeGroupMutation({
            command: createMutationCommand(),
            read: { ...createMutationRead(), group },
            facts: createMutationFacts()
        });
        expect(noOp).toMatchObject({
            outcome: 'no-op',
            receipt: {
                causalRevision: { groupRevision: 1, presenceRevision: 0 }
            }
        });
        const base: GroupPresenceSummary = {
            ...groupRef('pure-room'),
            causalRevision: { groupRevision: 1, presenceRevision: 0 },
            activePrincipalIds: [],
            activeSessionIds: [],
            activeSessions: [],
            activePrincipalCount: 0,
            activeSessionCount: 0,
            computedAtEpochMs: 1_000
        };
        const current = {
            entry: {
                ...group.entry,
                key: groupStatePresenceSummaryStorageKey(groupRef('pure-room')),
                value: JSON.stringify(base),
                revision: 0
            },
            value: base
        };
        const member = createMutationRead().actorMemberEntry!;
        const read = {
            group,
            members: [member],
            admissions: [],
            presenceSessions: [],
            current,
            publicationGrants: []
        };
        const canonical = computeGroupPresenceSummary({
            ref: groupRef('pure-room'),
            read,
            nowEpochMs: 2_000
        });
        expect(canonical).toEqual({ outcome: 'no-op', evaluatedAtEpochMs: 2_000, summary: base });
        expect(validateGroupPresenceSummary({
            ref: groupRef('pure-room'),
            read,
            nowEpochMs: 2_000,
            computed: canonical
        })).toEqual([]);
        const staleSession = presenceFor('alice', 'stale-session', 'stale-generation');
        const divergentValue = {
            ...base,
            activePrincipalIds: ['alice'],
            activeSessionIds: ['stale-session'],
            activeSessions: [staleSession],
            activePrincipalCount: 1,
            activeSessionCount: 1
        };
        const divergent = {
            ...read,
            current: {
                ...current,
                entry: { ...current.entry, value: JSON.stringify(divergentValue) },
                value: divergentValue
            }
        };
        const write = computeGroupPresenceSummary({
            ref: groupRef('pure-room'),
            read: divergent,
            nowEpochMs: 2_000
        });
        expect(write).toMatchObject({
            outcome: 'write',
            summary: {
                causalRevision: { groupRevision: 1, presenceRevision: 1 }
            }
        });
        expect(validateGroupPresenceSummary({
            ref: groupRef('pure-room'),
            read: divergent,
            nowEpochMs: 2_000,
            computed: write
        })).toEqual([]);
        const aheadValue = {
            ...divergentValue,
            causalRevision: { groupRevision: 2, presenceRevision: 1 }
        };
        const ahead = {
            ...read,
            current: {
                ...current,
                entry: { ...current.entry, value: JSON.stringify(aheadValue) },
                value: aheadValue
            }
        };
        const concurrent = computeGroupPresenceSummary({
            ref: groupRef('pure-room'),
            read: ahead,
            nowEpochMs: 2_000
        });
        expect(concurrent).toEqual({
            outcome: 'no-op',
            evaluatedAtEpochMs: 2_000,
            summary: aheadValue
        });
        expect(validateGroupPresenceSummary({
            ref: groupRef('pure-room'),
            read: ahead,
            nowEpochMs: 2_000,
            computed: concurrent
        })).toEqual([]);
        expect(() =>
            assertGroupPresenceSummaryRead(groupRef('pure-room'), {
                ...read,
                current: rekey(
                    current,
                    `${groupStatePresenceSummaryStorageKey(groupRef('pure-room'))}:wrong`
                )
            })
        ).toThrow(/canonical|key/i);
    });

    it('the summary read carries its grant rows and refuses one stored under another principal\'s key', () => {
        const read = { ...createExpiryCrossingRead(), admissions: [] };
        const grant = {
            ...REF,
            principalId: 'alice',
            topics: { 'room.feed': { publish: true, subscribe: true } },
            updated: read.group.value.created
        };
        const aliceKey = groupStatePublicationGrantStorageKey(REF, 'alice');

        expect(() => assertGroupPresenceSummaryRead(REF, { ...read, publicationGrants: [stored(aliceKey, grant)] }))
            .not.toThrow();
        expect(() =>
            assertGroupPresenceSummaryRead(REF, {
                ...read,
                publicationGrants: [stored(groupStatePublicationGrantStorageKey(REF, 'bob'), grant)]
            })
        ).toThrow(/canonical|key/i);
        expect(() =>
            assertGroupPresenceSummaryRead(REF, {
                ...read,
                publicationGrants: [stored(aliceKey, { ...grant, topics: {} })]
            })
        ).toThrow(/publication grant/i);
    });

    it('collects coordinated evaluation-time substitution and independent summary issues', () => {
        const read = { ...createExpiryCrossingRead(), current: null };
        const computed = computeGroupPresenceSummary({ ref: REF, read, nowEpochMs: 2_000 });
        if (computed.outcome !== 'write') {
            throw new Error('Expected a presence-summary write');
        }
        const substituted = {
            ...computed,
            evaluatedAtEpochMs: 3_000,
            summary: {
                ...computed.summary,
                computedAtEpochMs: 3_000,
                activeSessionCount: computed.summary.activeSessionCount + 1
            }
        };

        expect(
            validateGroupPresenceSummary({
                ref: REF,
                read,
                nowEpochMs: 2_000,
                computed: substituted
            }).map((issue) => issue.path)
        ).toEqual(expect.arrayContaining([
            'computed.evaluatedAtEpochMs',
            'computed.summary.computedAtEpochMs',
            'computed.summary.activeSessionCount'
        ]));
    });
});

function createExpiryCrossingRead(): GroupPresenceSummaryRead {
    const audit = {
        atEpochMs: 1_000,
        actor: { kind: 'service' as const, serviceId: 'summary-test' },
        reason: null,
        traceId: null,
        requestId: 'summary-test'
    };
    const group = createExpiryCrossingGroup(audit);
    const member = createExpiryCrossingMember(audit);
    const presence = createExpiryCrossingPresence();
    const current = createExpiryCrossingSummary();

    return {
        group: stored(groupStateGroupStorageKey(REF), group),
        members: [stored(groupStateMemberStorageKey({ ...REF, principalId: 'alice' }), member)],
        admissions: [
            stored(
                groupStatePresenceAdmissionStorageKey({
                    ...REF,
                    principalId: 'alice'
                }),
                presence.admission
            )
        ],
        presenceSessions: [
            stored(
                groupStatePresenceSessionStorageKey({
                    ...REF,
                    sessionId: 'alice-session'
                }),
                presence.session
            )
        ],
        current: stored(groupStatePresenceSummaryStorageKey(REF), current),
        publicationGrants: []
    };
}

function createActivePresenceRead(): GroupPresenceSummaryRead {
    const read = createExpiryCrossingRead();
    const storedSession = read.presenceSessions[0];
    if (!storedSession) {
        throw new Error('Expected an active presence session');
    }
    const session = storedSession.value;
    const summary: GroupPresenceSummary = {
        ...createExpiryCrossingSummary(),
        activePrincipalIds: [session.principalId],
        activeSessionIds: [session.sessionId],
        activeSessions: [session],
        activePrincipalCount: 1,
        activeSessionCount: 1
    };
    return {
        ...read,
        current: stored(groupStatePresenceSummaryStorageKey(REF), summary)
    };
}

function createExpiryCrossingGroup(audit: Group['created']): Group {
    return createTestGroup({
        ...REF,
        displayName: 'Summary group',
        activeMemberCount: 1,
        ownerPrincipalId: 'alice',
        snapshotVersion: 1,
        metadataVersion: 1,
        rosterVersion: 1,
        presenceVersion: 1,
        expiresAtEpochMs: 1_500,
        created: audit,
        updated: audit
    });
}

function createExpiryCrossingMember(audit: GroupMember['updated']): GroupMember {
    return {
        ...REF,
        principalId: 'alice',
        role: 'owner',
        status: 'active',
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        left: null,
        removed: null,
        banned: null,
        joined: audit,
        updated: audit
    };
}

function createExpiryCrossingPresence(): ExpiryCrossingPresence {
    const admitted = {
        sessionId: 'alice-session',
        generationId: 'alice-generation',
        connectionGenerationId: 'alice-ws-generation',
        generationVersion: 1_000,
        connectedAtEpochMs: 1_000
    };
    const admission: GroupPresenceAdmission = {
        ...REF,
        principalId: 'alice',
        admittedSessions: [admitted],
        updatedAtEpochMs: 1_000
    };
    const session: GroupPresenceSession = {
        ...REF,
        principalId: 'alice',
        ...admitted,
        publicationKey: null,
        drainingAtEpochMs: null,
        lastHeartbeatAtEpochMs: 1_000,
        expiresAtEpochMs: 10_000,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };

    return { admission, session };
}

function createExpiryCrossingSummary(): GroupPresenceSummary {
    return {
        ...REF,
        causalRevision: { groupRevision: 1, presenceRevision: 1 },
        activePrincipalIds: [],
        activeSessionIds: [],
        activeSessions: [],
        activePrincipalCount: 0,
        activeSessionCount: 0,
        computedAtEpochMs: 1_000
    };
}

function stored<T>(key: string, value: T) {
    return {
        entry: {
            key,
            value: JSON.stringify(value),
            expireAtTimestamp: Number.MAX_SAFE_INTEGER,
            updatedTimestamp: new Date(0).toISOString(),
            revision: 0
        },
        value
    };
}
