import type { RallarServerAppInbox } from '@shared-server/rallar-server/rallar-server-app-inbox.ts';
import type { AppInboxMessageContext } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { computeSha256CanonicalJson } from '@shared-server/rallar-system/protocol/compute-sha256-canonical-json.ts';
import { computeRuntimeStateConditionalWrite } from '@shared-server/runtime-state/compute-runtime-state-conditional-write.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { writeRuntimeStateConditional } from '@shared-server/runtime-state/postgres/write-runtime-state-conditional.ts';
import { requireEpoch, requireExactKeys, requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';

import { openTableInbox } from './open-table-inbox.ts';

const namespace = 'table:tournament';

export namespace TableSnapshotStore {
    export interface Save {
        readonly lobbyId: string;
        readonly closesAt: number;
        readonly expectedRevision: number;
        readonly value: string;
    }
}

export class TableSnapshotStore {
    private readonly runtime: Awaited<ReturnType<typeof openTableInbox>>;
    private readonly repository: PSqlRuntimeStateRepository;
    private readonly operation: RallarServerAppInbox.Operation<TableSnapshotStore.Save, boolean>;

    static async open(directory: string) {
        const runtime = await openTableInbox(directory);
        try {
            const store = new TableSnapshotStore(runtime);
            runtime.appInbox.start();
            runtime.engine.start();
            return store;
        }
        catch (error) {
            await runtime.raw.close();
            throw error;
        }
    }

    private constructor(runtime: Awaited<ReturnType<typeof openTableInbox>>) {
        this.runtime = runtime;
        this.repository = new PSqlRuntimeStateRepository(runtime.database);
        this.operation = runtime.appInbox.register({
            type: 'app:table:snapshot',
            decodeEnvelope: ({ data }) => decodeSave(data),
            encodeEnvelope: (command) => ({ data: { ...command } }),
            toLogicalCommand: (command) => ({ ...command }),
            toBinding: (command) => ({
                contextId: snapshotKey(command.lobbyId, command.closesAt),
                resourceId: computeSha256CanonicalJson({ ...command })
            }),
            materialize: (command) => command,
            encodeResult: (result) => result,
            decodeResult: (value) => {
                if (typeof value !== 'boolean') {
                    throw new TypeError('Invalid snapshot receipt');
                }
                return value;
            },
            writeQueuedCommand: (command, context) => this.writeSnapshot(command, context)
        });
    }

    async read(lobbyId: string, closesAt: number) {
        const key = snapshotKey(lobbyId, closesAt);
        const row = await this.repository.findEntry(namespace, key);
        if (!row) {
            return;
        }
        const save = decodeSave(JSON.parse(row.value));
        if (
            row.key !== key || save.lobbyId !== lobbyId || save.closesAt !== closesAt ||
            row.expireAtTimestamp !== closesAt || save.expectedRevision !== row.revision
        ) {
            throw new TypeError('Corrupt tournament snapshot');
        }
        return { revision: row.revision + 1, value: save.value };
    }

    async save(command: TableSnapshotStore.Save): Promise<boolean> {
        if (command.closesAt <= Date.now()) {
            return false;
        }
        const result = await this.operation.submit({ command: decodeSave(command), traceId: crypto.randomUUID() });
        if (result.left) {
            throw new Error(result.left.message);
        }
        return result.right!;
    }

    private async writeSnapshot(command: TableSnapshotStore.Save, context: AppInboxMessageContext<boolean>) {
        const { lobbyId, closesAt, expectedRevision } = command;
        const before = await this.read(lobbyId, closesAt);
        const { appInbox } = this.runtime;
        if (closesAt <= Date.now() || (before?.revision ?? 0) !== expectedRevision) {
            return appInbox.commit(context, false, async () => {});
        }
        const row = {
            namespace,
            key: snapshotKey(lobbyId, closesAt),
            expireAtTimestamp: closesAt,
            value: JSON.stringify(command)
        };
        const write = computeRuntimeStateConditionalWrite(
            before
                ? { ...row, operation: 'update', expectedRevision: before.revision - 1 }
                : { ...row, operation: 'insert' }
        );
        return appInbox.commit(context, true, async (transaction) => {
            const result = await writeRuntimeStateConditional(transaction, write);
            if (result.status === 'conflict') {
                throw new RuntimeStateWriteConflictError();
            }
        });
    }

    async close() {
        this.runtime.appInbox.stop();
        try {
            await this.runtime.engine.stop();
        }
        finally {
            await this.runtime.raw.close();
        }
    }
}

function snapshotKey(lobbyId: string, closesAt: number) {
    return computeSha256CanonicalJson({ lobbyId, closesAt });
}

function decodeSave(value: unknown): TableSnapshotStore.Save {
    const row = requireRecord(value, 'Table snapshot');
    requireExactKeys(row, ['lobbyId', 'closesAt', 'expectedRevision', 'value'], 'Table snapshot');
    requireString(row.lobbyId, 'Lobby');
    requireEpoch(row.closesAt, 'Close time');
    requireString(row.value, 'Snapshot');
    if (
        typeof row.expectedRevision !== 'number' || !Number.isSafeInteger(row.expectedRevision) ||
        row.expectedRevision < 0
    ) {
        throw new TypeError('Invalid snapshot revision');
    }
    return { lobbyId: row.lobbyId, closesAt: row.closesAt, value: row.value, expectedRevision: row.expectedRevision };
}
