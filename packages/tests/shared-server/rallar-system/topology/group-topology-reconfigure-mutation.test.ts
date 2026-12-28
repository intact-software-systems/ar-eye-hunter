import type { PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { describe, expect, it, vi } from 'vitest';

import { resolveGroupTopologyConfig } from '@shared-server/rallar-system/topology/config/group-topology-config.ts';
import { RtcTopologyOutboxWriter } from '@shared-server/rallar-system/topology/mutation/rtc-topology-outbox-writer.ts';
import { toTopologyReshapeBounds } from '@shared-server/rallar-system/topology/planning/reshape-gate/to-topology-reshape-bounds.ts';
import { GroupTopologyReconfigureMutation } from '@shared-server/rallar-system/topology/reconfigure/group-topology-reconfigure-mutation.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';

import { TEST_APP_INBOX_FINISHED_RETENTION_MS } from '../app-inbox/test-support/test-app-inbox-finished-retention.ts';
import {
    createTopologyTestAuthorityGuard,
    createTopologyTestGroupRef,
    createTopologyTestGroupSnapshot
} from './config/mutation/group-topology-config-mutation-test-fixtures.ts';

describe('GroupTopologyReconfigureMutation', () => {
    it('computes the deterministic explicit outbox intent from the captured command', () => {
        const mutation = createMutation();
        const command = createCommand();
        const read = createRead();

        const computed = mutation.compute(command, read);

        expect(computed).toMatchObject({
            commandId: 'reconfigure-request',
            resourceId: 'reconfigure-request:rtc-topology-recompute:explicit',
            // The route commands a replan, so its work must not be stamped
            // automatic: the planner freezes automatic work under `commanded`
            // and `corrupt`, which would discard the command in exactly the
            // mode that exists to honour it (product decision 4).
            origin: 'commanded',
            aggregateRef: createTopologyTestGroupRef(),
            acceptedCausalRevision: { groupRevision: 1, presenceRevision: 1 },
            effectKind: 'rtc-topology-recompute',
            payloadKind: 'group-revision',
            createdAtEpochMs: 1_000,
            senderId: 'owner',
            requestOptions: {
                topologyKind: { action: 'preserve' },
                degreeLimit: { action: 'set', value: 7 },
                treeMinSize: { action: 'preserve' },
                meshMinSize: { action: 'preserve' },
                meshParamK: { action: 'preserve' }
            },
            publish: true
        });
        expect(command).not.toHaveProperty('traceId');
        expect(decodePersistedALMessage(computed.outboxWrite.entry.resource).id.traceId).toBe(
            'trace-group-topology-reconfigure-mutation'
        );
        expect(mutation.validate(command, read, computed)).toEqual([]);
    });

    it('rejects a non-admin actor who cannot update the current group', () => {
        const mutation = createMutation();
        const command = { ...createCommand(), actorPrincipalId: 'intruder' };
        const read = createRead();

        const issues = mutation.validate(command, read, mutation.compute(command, read));

        expect(issues).toEqual([
            expect.objectContaining({
                code: 'member-not-active',
                path: ['command', 'actorPrincipalId']
            })
        ]);
        expect(issues[0]?.cause).toHaveProperty(
            'message',
            'Forbidden: An active group member is required for this operation.'
        );
    });

    it('does not duplicate a lifecycle denial as a dependent governance denial', () => {
        const mutation = createMutation();
        const command = { ...createCommand(), actorPrincipalId: 'intruder' };
        const read = createRead();
        const expiredRead = {
            ...read,
            authority: {
                ...read.authority,
                group: {
                    ...read.authority.group,
                    group: { ...read.authority.group.group, expiresAtEpochMs: 500 }
                }
            }
        };

        expect(mutation.validate(command, expiredRead, mutation.compute(command, expiredRead))).toEqual([
            expect.objectContaining({ code: 'group-not-active' })
        ]);
    });

    it('uses only the administrator decision captured in read', () => {
        const command = { ...createCommand(), actorPrincipalId: 'intruder' };
        const mutation = createMutation(() => {
            throw new Error('Validate must not reread administrator authority');
        });
        const callerDeniedCommand = { ...command, isPlatformAdmin: false };
        const callerAllowedCommand = { ...command, isPlatformAdmin: true };

        const adminRead = createRead(true);
        const memberRead = createRead(false);
        expect(mutation.validate(
            callerDeniedCommand,
            adminRead,
            mutation.compute(callerDeniedCommand, adminRead)
        )).toEqual([]);
        expect(mutation.validate(
            callerAllowedCommand,
            memberRead,
            mutation.compute(callerAllowedCommand, memberRead)
        )).toEqual([
            expect.objectContaining({ code: 'member-not-active' })
        ]);
    });

    it.each([
        [
            'publication flag',
            (computed: ReturnType<GroupTopologyReconfigureMutation['compute']>) => ({
                ...computed,
                publish: false
            })
        ],
        [
            'payload kind',
            (computed: ReturnType<GroupTopologyReconfigureMutation['compute']>) => {
                const altered = { ...computed };
                Reflect.set(altered, 'payloadKind', 'snapshot');
                return altered;
            }
        ],
        [
            'request options',
            (computed: ReturnType<GroupTopologyReconfigureMutation['compute']>) => {
                const altered = { ...computed };
                Reflect.set(altered, 'requestOptions', {
                    topologyKind: 'tree',
                    unexpected: true
                });
                return altered;
            }
        ],
        [
            'aggregate identity',
            (computed: ReturnType<GroupTopologyReconfigureMutation['compute']>) => ({
                ...computed,
                aggregateRef: { ...computed.aggregateRef, groupId: 'other-group' }
            })
        ]
    ])('rejects an altered %s before the transaction boundary', (_label, corrupt) => {
        const mutation = createMutation();
        const command = createCommand();
        const read = createRead();
        const computed = corrupt(mutation.compute(command, read));

        expect(mutation.validate(command, read, computed)).toEqual(expect.arrayContaining([
            expect.objectContaining({ code: 'computed-projection-invalid' })
        ]));
    });

    it('writes the computed authority and outbox without decoding in the transaction', async () => {
        const mutation = createMutation();
        const command = createCommand();
        const read = createRead();
        const computed = mutation.compute(command, read);
        expect(mutation.validate(command, read, computed)).toEqual([]);
        const parse = vi.spyOn(JSON, 'parse').mockImplementation(() => {
            throw new Error('Decoding entered the transaction');
        });

        try {
            await expect(mutation.write(createSuccessfulTransaction(), computed)).resolves.toBeUndefined();
        }
        finally {
            parse.mockRestore();
        }
    });
});

function createSuccessfulTransaction(): PSqlSql {
    const sql = (
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[],
        ..._values: readonly PSqlParameter[]
    ): Promise<readonly object[]> | object => {
        if (Array.isArray(stringsOrValues) && !Object.hasOwn(stringsOrValues, 'raw')) {
            return {};
        }
        const query = (stringsOrValues as TemplateStringsArray).join(' ');
        return Promise.resolve(
            query.includes('returning ri_row_id') ? [{ ri_row_id: 1n }] : [{ revision: 1 }]
        );
    };
    return Object.assign(sql, {
        begin: async <T>(_write: (transaction: PSqlSql) => Promise<T>): Promise<T> => {
            throw new Error('Reconfigure write must not open a transaction');
        }
    }) as PSqlSql;
}

function createMutation(
    isPlatformAdmin: (principalId: string) => boolean = () => false
): GroupTopologyReconfigureMutation {
    return new GroupTopologyReconfigureMutation({
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        groupStateRepository: {} as never,
        readPlanningAuthority: async () => createRead().authority,
        isPlatformAdmin,
        outboxWriter: new RtcTopologyOutboxWriter({ recordWrite: () => undefined })
    });
}

function createCommand() {
    return {
        groupRef: createTopologyTestGroupRef(),
        commandId: 'reconfigure-request',
        actorPrincipalId: 'owner',
        capturedAtEpochMs: 1_000,
        requestOptions: { degreeLimit: 7 },
        publish: true
    } as const;
}

function createRead(actorIsPlatformAdmin = false) {
    return {
        authority: {
            group: createTopologyTestGroupSnapshot(),
            config: resolveGroupTopologyConfig({}),
            kindHysteresisWidths: { meshExitWidth: 4, treeExitWidth: 0 },
            rttReportingDegreeLimit: 5,
            rttMeasurements: [],
            deadLinkReports: [],
            deadLinkEndSessionIds: [],
            rttReplanMinimumLayoutAgeMs: 15_000,
            replanning: 'auto' as const,
            reshapeBounds: toTopologyReshapeBounds({ status: 'absent' }),
            nowEpochMs: 1_000
        },
        authorityGuard: createTopologyTestAuthorityGuard(),
        actorIsPlatformAdmin,
        finishedRetentionMs: TEST_APP_INBOX_FINISHED_RETENTION_MS,
        traceId: 'trace-group-topology-reconfigure-mutation'
    };
}
