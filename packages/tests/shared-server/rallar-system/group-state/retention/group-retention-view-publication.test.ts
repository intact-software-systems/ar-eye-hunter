import { GROUP_SESSION_INTENTS_NAMESPACE, groupSessionIntentKey } from '@shared-server/rallar-system/group-state/schedule/group-session-intent-storage.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { decodePersistedALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { decodeViewInvalidationMessage } from '@shared/api/views/view-invalidation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { expect, it } from 'vitest';
import {
    commitMutation,
    commitRetention,
    createRetentionDatabaseFixture,
    prepareMutation,
    prepareRetention,
    requireMutationWrite,
    RETENTION_REF,
    seedRetentionRoom
} from './group-retention-database-fixture.ts';

it('archives and retires scheduled rooms with redacted notices to retained private intents in the same transaction', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture);
        const group = (await fixture.repository.findGroupEntry(RETENTION_REF))!;
        await fixture.repository.updateGroup({
            ...group.value,
            maxMembers: 4,
            metadata: {
                ...group.value.metadata,
                rallarSessionSchedule: {
                    revision: 2,
                    startsAtEpochMs: fixture.nowEpochMs,
                    cancelledAtEpochMs: fixture.nowEpochMs
                }
            }
        }, group.entry.revision);
        await fixture.runtime.upsert({
            namespace: GROUP_SESSION_INTENTS_NAMESPACE,
            key: groupSessionIntentKey(RETENTION_REF, 'needs-confirmation'),
            value: JSON.stringify({ ...RETENTION_REF, principalId: 'needs-confirmation', reviewedScheduleRevision: 1 }),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
        await commitRetention(fixture, (await prepareRetention(fixture, 'observe-empty')).computed);
        fixture.nowEpochMs += 1001;
        const archive = (await prepareRetention(fixture, 'archive')).computed;
        expect(archive.outcome).toBe('write');
        await commitRetention(fixture, archive);
        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe('archived');
        expect(await fixture.repository.findSessionIntentEntry(RETENTION_REF, 'needs-confirmation')).toBeDefined();
        fixture.nowEpochMs += 604800000;
        const { ingress, computed: retire } = await prepareRetention(fixture, 'retire');
        await commitRetention(fixture, retire);
        expect(await fixture.repository.findSessionIntentEntry(RETENTION_REF, 'needs-confirmation')).toBeUndefined();
        const rows = await fixture.storage.sql<
            readonly { ri_resource: string; }[]
        >`select ri_resource from resource_inbox where ri_topic_id = 'view.invalidated'`;
        const notices = rows.map(({ ri_resource }) => decodeViewInvalidationMessage(decodePersistedALMessageValue(JSON.parse(ri_resource))));
        expect(notices.filter((notice) => notice.principalId === 'needs-confirmation')).toHaveLength(2);
        expect(notices.filter(notice => notice.resource === 'sessions').every(notice => !('groupId' in notice))).toBe(true);
        expect(notices.filter(notice => notice.resource === 'room-access' && notice.changeId === ingress.commandHash)).toEqual([
            expect.objectContaining({ principalId: 'owner', groupId: RETENTION_REF.groupId })
        ]);
    }
    finally {
        await fixture.storage.close();
    }
});

it('archives a temporary lobby with its exclusive seat release and private notice in one write', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture, RETENTION_REF, { returnWindowMs: 120000, claimWindowMs: 60000 });
        expect(await fixture.repository.findLobbyCommitmentEntry(RETENTION_REF, 'owner')).toBeDefined();
        await commitRetention(fixture, (await prepareRetention(fixture, 'observe-empty')).computed);
        fixture.nowEpochMs += 1000;
        const archive = (await prepareRetention(fixture, 'archive')).computed;
        await commitRetention(fixture, archive);
        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe('archived');
        expect(await fixture.repository.findLobbyCommitmentEntry(RETENTION_REF, 'owner')).toBeUndefined();
        expect(await fixture.repository.findGroupLobbyEntry(RETENTION_REF)).toBeUndefined();
        const rows = await fixture.storage.sql<readonly { ri_resource: string }[]>
            `select ri_resource from resource_inbox where ri_topic_id = 'view.invalidated'`;
        const lobbyNotices = rows.map(row => decodeViewInvalidationMessage(decodePersistedALMessageValue(JSON.parse(row.ri_resource))))
            .filter(notice => notice.resource === 'room-lobby');
        expect(lobbyNotices.map(notice => notice.principalId)).toEqual(['owner', 'owner']);
    }
    finally {
        await fixture.storage.close();
    }
});

it('tells every active member when a temporary room is archived, and nobody when it is only seen empty', async () => {
    const fixture = await createRetentionDatabaseFixture();
    const readAccessNotices = async () => {
        const rows = await fixture.storage.sql<
            readonly { ri_resource: string; }[]
        >`select ri_resource from resource_inbox where ri_topic_id = 'view.invalidated'`;
        return rows.map((row) => decodeViewInvalidationMessage(decodePersistedALMessageValue(JSON.parse(row.ri_resource))))
            .filter((notice) => notice.resource === 'room-access');
    };
    try {
        await seedRetentionRoom(fixture);
        for (const [targetPrincipalId, status] of [['staying', 'active'], ['gone', 'active'], ['gone', 'left']] as const) {
            const { computed } = await prepareMutation(
                fixture,
                mutationDescriptor({
                    operation: 'upsertMember',
                    scope: RETENTION_REF,
                    groupId: RETENTION_REF.groupId,
                    targetPrincipalId,
                    request: { requestId: `${targetPrincipalId}-${status}`, status, actorPrincipalId: 'owner' }
                })
            );
            await commitMutation(fixture, requireMutationWrite(computed));
        }
        const before = await readAccessNotices();
        await commitRetention(fixture, (await prepareRetention(fixture, 'observe-empty')).computed);
        expect(await readAccessNotices()).toEqual(before);
        fixture.nowEpochMs += 1001;
        const { ingress, computed } = await prepareRetention(fixture, 'archive');
        await commitRetention(fixture, computed);
        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe('archived');
        const notices = (await readAccessNotices()).filter((notice) => notice.changeId === ingress.commandHash);
        expect(notices.map((notice) => [notice.principalId, notice.groupId]).sort()).toEqual([
            ['owner', RETENTION_REF.groupId],
            ['staying', RETENTION_REF.groupId]
        ]);
    }
    finally {
        await fixture.storage.close();
    }
});
