import { PSqlClientStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-client-state-event-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { ClientStateRepository } from '@shared-server/rallar-system/client-state/persistence/client-state-repository.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { createGroupStateService } from '@shared-server/rallar-system/group-state/group-state-service.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { groupStateMemberStorageKey } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-storage-key.ts';
import { groupStatePresenceSessionStorageKey } from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../../../../packages/tests/shared-server/rallar-system/app-inbox/test-support/test-app-inbox-finished-retention.ts';
import { withPGliteSql } from './pglite-auth-test-harness.ts';
import {
    applyPGliteGroupMutation,
    canonicalAuditStamp,
    groupFixture
} from './pglite-state-mutation-test-runtime.ts';

const FUTURE_MS = Date.parse('9999-12-31T23:59:59.999Z');

test('PGlite runtime-state transactions isolate nested savepoint rollback', async () => {
    await withPGliteSql(async (sql) => {
        const repository = new PSqlRuntimeStateRepository(sql);

        await repository.begin(async (outer) => {
            await outer.upsert({ namespace: 'nested-tx', key: 'outer', value: 'outer', expireAtTimestamp: FUTURE_MS });
            await assert.rejects(
                async () => {
                    await outer.begin(async (inner) => {
                        await inner.upsert({ namespace: 'nested-tx', key: 'rolled-back', value: 'rolled-back', expireAtTimestamp: FUTURE_MS });
                        throw new Error('rollback nested savepoint');
                    });
                },
                /rollback nested savepoint/
            );
            assert.equal(await outer.findEntry('nested-tx', 'rolled-back'), undefined);

            await outer.begin(async (inner) => {
                await inner.upsert({ namespace: 'nested-tx', key: 'committed', value: 'committed', expireAtTimestamp: FUTURE_MS });
            });
        });

        assert.equal((await repository.findEntry('nested-tx', 'outer'))?.value, 'outer');
        assert.equal((await repository.findEntry('nested-tx', 'committed'))?.value, 'committed');
        assert.equal(await repository.findEntry('nested-tx', 'rolled-back'), undefined);
    });
});

test('PSqlRuntimeStateRepository treats encoded prefix characters literally', async () => {
    await withPGliteSql(async (sql) => {
        const repository = new PSqlRuntimeStateRepository(sql);
        const literalPrefix = 'app=ops%2Fapp:ws=workspace%3Ablue';
        const wildcardCollisionPrefix = 'app=opsZZ2Fapp:ws=workspaceZZ3Ablue';

        await repository.upsert(
            { namespace: 'runtime-prefix', key: `${literalPrefix}:group=room-a`, value: '{"room":"a"}', expireAtTimestamp: FUTURE_MS }
        );
        await repository.upsert(
            { namespace: 'runtime-prefix', key: `${literalPrefix}:group=room-b`, value: '{"room":"b"}', expireAtTimestamp: FUTURE_MS }
        );
        await repository.upsert(
            { namespace: 'runtime-prefix', key: `${wildcardCollisionPrefix}:group=room-b`, value: '{"room":"b"}', expireAtTimestamp: FUTURE_MS }
        );

        const entries = await repository.findEntriesByPrefix(
            'runtime-prefix',
            `${literalPrefix}:`
        );
        const firstPage = await repository.findEntriesByPrefixPage(
            'runtime-prefix',
            `${literalPrefix}:`,
            { limit: 1 }
        );
        const secondPage = await repository.findEntriesByPrefixPage(
            'runtime-prefix',
            `${literalPrefix}:`,
            {
                afterKey: `${literalPrefix}:group=room-a`,
                limit: 1
            }
        );

        assert.deepEqual(entries.map((entry) => entry.key), [
            `${literalPrefix}:group=room-a`,
            `${literalPrefix}:group=room-b`
        ]);
        assert.deepEqual(firstPage.map((entry) => entry.key), [
            `${literalPrefix}:group=room-a`
        ]);
        assert.deepEqual(secondPage.map((entry) => entry.key), [
            `${literalPrefix}:group=room-b`
        ]);
    });
});

test('PGlite runtime-state hierarchy isolates sibling key segments', async () => {
    await withPGliteSql(async (sql) => {
        const runtime = new PSqlRuntimeStateRepository(sql);
        const clients = new ClientStateRepository(runtime, new PSqlClientStateEventRepository(runtime.sql));
        const groups = new GroupStateRepository(runtime, new PSqlGroupStateEventRepository(runtime.sql));
        const audit = canonicalAuditStamp(1);

        assert.equal(
            (await clients.insertPrincipal({
                applicationId: 'app',
                workspaceId: 'foo',
                principalId: 'alice',
                username: 'alice',
                displayName: null,
                avatarUrl: null,
                authProvider: null,
                externalSubjectId: null,
                roles: [],
                metadata: {},
                status: 'active',
                snapshotVersion: 1,
                profileVersion: 1,
                presenceVersion: 1,
                created: audit,
                updated: audit,
                lastSeenAtEpochMs: null,
                disabled: null,
                deleted: null
            })).status,
            'applied'
        );
        assert.equal(
            (await clients.insertPrincipal({
                applicationId: 'app',
                workspaceId: 'foobar',
                principalId: 'bob',
                username: 'bob',
                displayName: null,
                avatarUrl: null,
                authProvider: null,
                externalSubjectId: null,
                roles: [],
                metadata: {},
                status: 'active',
                snapshotVersion: 1,
                profileVersion: 1,
                presenceVersion: 1,
                created: audit,
                updated: audit,
                lastSeenAtEpochMs: null,
                disabled: null,
                deleted: null
            })).status,
            'applied'
        );
        await groups.putGroup(groupFixture({
            applicationId: 'app',
            workspaceId: 'foo',
            groupId: 'room'
        }, 'Foo room'));
        await groups.putGroup(groupFixture({
            applicationId: 'app',
            workspaceId: 'foobar',
            groupId: 'room'
        }, 'Foobar room'));

        assert.deepEqual(
            (await clients.listPrincipals({ applicationId: 'app', workspaceId: 'foo' }))
                .map((value) => value.workspaceId),
            ['foo']
        );
        assert.deepEqual(
            (await groups.listGroups({ applicationId: 'app', workspaceId: 'foo' }))
                .map((value) => value.workspaceId),
            ['foo']
        );
    });
});

test(
    'PGlite group-state reads fail closed on a directly seeded noncanonical wrong-scope row',
    async () => {
        await withPGliteSql(async (sql) => {
            const ref = {
                applicationId: 'pglite-noncanonical-scope-app',
                workspaceId: 'main',
                groupId: 'pglite-noncanonical-scope-group'
            };
            // Deliberately degenerate: a noncanonical row carrying the sentinel workspace and
            // partial audit stamps. It must stay a hand-built payload, because the point
            // of the test is the exact stored shape a current writer would never produce.
            const storedGroup = {
                ...ref,
                workspaceId: '_',
                displayName: 'Noncanonical explicit sentinel',
                kind: 'room',
                status: 'active',
                joinMode: 'open',
                metadata: {},
                activeMemberCount: 0,
                ownerPrincipalId: 'owner',
                snapshotVersion: 1,
                metadataVersion: 1,
                rosterVersion: 1,
                presenceVersion: 0,
                created: { atEpochMs: 1_000 },
                updated: { atEpochMs: 1_000 }
            };
            await sql`
      insert into runtime_state_store (
        store_namespace, store_key, store_value, expire_at_ts
      ) values (
        'group-state:groups',
        'app=pglite-noncanonical-scope-app:ws=main:group=pglite-noncanonical-scope-group',
        ${JSON.stringify(storedGroup)},
        ${new Date(FUTURE_MS)}
      )
    `;
            const repository = new GroupStateRepository(
                new PSqlRuntimeStateRepository(sql),
                new PSqlGroupStateEventRepository(sql)
            );

            for (
                const read of [
                    () => repository.findGroup(ref),
                    () => repository.readSnapshot(ref),
                    () =>
                        repository.listGroups({
                            applicationId: ref.applicationId,
                            workspaceId: ref.workspaceId
                        }),
                    () =>
                        repository.listSnapshots({
                            applicationId: ref.applicationId,
                            workspaceId: ref.workspaceId
                        }),
                    () =>
                        repository.listSnapshotsPage(
                            {
                                applicationId: ref.applicationId,
                                workspaceId: ref.workspaceId
                            },
                            { limit: 10 }
                        )
                ]
            ) {
                await assert.rejects(read, (error) =>
                    error instanceof Error &&
                    'code' in error &&
                    error.code === 'group-state-repository-invariant-corruption');
            }
        });
    }
);

test(
    'PGlite group-state reads reject complete-contract corruption across public boundaries',
    async () => {
        await withPGliteSql(async (sql) => {
            const cases = [
                { kind: 'group', namespace: 'group-state:groups', field: 'joinMode' },
                { kind: 'member', namespace: 'group-state:members', field: 'status' },
                { kind: 'session', namespace: 'group-state:sessions', field: 'generationId' },
                {
                    kind: 'summary',
                    namespace: 'group-state:presence-summaries',
                    field: 'causalRevision'
                }
            ] as const;

            for (const testCase of cases) {
                const scope = {
                    applicationId: `pglite-complete-${testCase.kind}`,
                    workspaceId: 'main'
                };
                const ref = { ...scope, groupId: `group-${testCase.kind}` };
                const authority = {
                    clientId: 'alice',
                    sessionId: `alice-session-${testCase.kind}`,
                    accessToken: `alice-token-${testCase.kind}`,
                    username: 'alice',
                    issuedAtEpochMs: 1,
                    expiresAtEpochMs: FUTURE_MS
                };
                const nowEpochMs = Date.now();
                const runtime = new PSqlRuntimeStateRepository(sql);
                const authSessionRepository = new AuthSessionRepository(runtime);
                await authSessionRepository.putSession(authority);
                let eventSequence = 0;
                const service = createGroupStateService({
                    finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
                    readPlannedLayoutRow: () => Promise.resolve(null),
                    readAcceptedLayoutRow: () => Promise.resolve(null),
                    runtimeRepository: runtime,
                    groupStateEventStore: new PSqlGroupStateEventRepository(sql),
                    now: () => nowEpochMs,
                    randomId: () => `event-${testCase.kind}-${eventSequence++}`,
                    serviceId: `pglite-complete-${testCase.kind}`
                });
                await applyPGliteGroupMutation({
                    sql,
                    service,
                    descriptor: mutationDescriptor({
                        operation: 'createGroup',
                        scope,
                        groupId: ref.groupId,
                        request: {
                            groupId: ref.groupId,
                            displayName: `Complete ${testCase.kind}`,
                            kind: 'room',
                            joinMode: 'open',
                            createdByPrincipalId: 'alice',
                            requestId: `create-${testCase.kind}`
                        }
                    }),
                    authority
                });
                if (testCase.kind === 'session') {
                    await applyPGliteGroupMutation({
                        sql,
                        service,
                        descriptor: mutationDescriptor({
                            operation: 'connectPresence',
                            scope,
                            groupId: ref.groupId,
                            request: {
                                principalId: 'alice',
                                generationId: `generation-${testCase.kind}`,
                                connectionGenerationId: `ws-generation-${testCase.kind}`,
                                publicationKey: null,
                                connectedAtEpochMs: nowEpochMs,
                                lastHeartbeatAtEpochMs: nowEpochMs,
                                expiresAtEpochMs: nowEpochMs + 60_000,
                                actorPrincipalId: 'alice',
                                actorSessionId: authority.sessionId,
                                requestId: `connect-${testCase.kind}`
                            },
                            targetPrincipalId: 'alice',
                            sessionId: authority.sessionId
                        }),
                        authority
                    });
                }

                const storageKey = testCase.kind === 'member'
                    ? groupStateMemberStorageKey({ ...ref, principalId: 'alice' })
                    : testCase.kind === 'session'
                    ? groupStatePresenceSessionStorageKey({ ...ref, sessionId: authority.sessionId })
                    : groupStateGroupStorageKey(ref);
                await sql`
        update runtime_state_store
        set store_value = (store_value::jsonb - ${testCase.field})::text
        where store_namespace = ${testCase.namespace}
          and store_key = ${storageKey}
      `;

                const repository = new GroupStateRepository(runtime, new PSqlGroupStateEventRepository(runtime.sql));
                const reads = testCase.kind === 'group'
                    ? [
                        () => repository.findGroup(ref),
                        () => repository.listGroups(scope),
                        () => repository.readSnapshot(ref),
                        () => repository.listSnapshots(scope),
                        () => repository.listSnapshotsPage(scope, { limit: 10 })
                    ]
                    : testCase.kind === 'member'
                    ? [
                        () => repository.findMember({ ...ref, principalId: 'alice' }),
                        () => repository.listMembers(ref),
                        () => repository.readSnapshot(ref),
                        () => repository.listSnapshots(scope),
                        () => repository.listSnapshotsPage(scope, { limit: 10 })
                    ]
                    : testCase.kind === 'session'
                    ? [
                        () => repository.findPresenceSession({ ...ref, sessionId: authority.sessionId }),
                        () => repository.listPresenceSessions(ref),
                        () => repository.listAllPresenceSessions(),
                        () => repository.readSnapshot(ref),
                        () => repository.listSnapshots(scope),
                        () => repository.listSnapshotsPage(scope, { limit: 10 })
                    ]
                    : [
                        () => repository.findPresenceSummaryEntry(ref),
                        () => repository.readSnapshot(ref),
                        () => repository.listSnapshots(scope),
                        () => repository.listSnapshotsPage(scope, { limit: 10 })
                    ];
                for (const [readIndex, read] of reads.entries()) {
                    await assert.rejects(
                        read,
                        (error) =>
                            error instanceof Error &&
                            'code' in error &&
                            error.code === 'group-state-repository-invariant-corruption',
                        `${testCase.kind} public read ${readIndex} accepted a corrupt persisted record`
                    );
                }
            }
        });
    }
);
