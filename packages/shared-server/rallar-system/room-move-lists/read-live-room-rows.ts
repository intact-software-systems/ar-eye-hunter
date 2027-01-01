import type { RuntimeStateReadBatchSelector } from '../../runtime-state/read-batch/runtime-state-read-batch.ts';
import type { RuntimeStateEntryValue } from '../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateRepositoryLike } from '../../runtime-state/runtime-state-repository.ts';
import { toGroupStateReadBatchLiveSelections } from '../group-state/persistence/group-state-persistence-contracts.ts';
import type { JsonWireValue } from '../protocol/json-wire-identity.ts';

export type RoomRowReader = Pick<RuntimeStateRepositoryLike, 'readRuntimeStateBatch'>;

export async function readLiveRoomRows(
    runtime: RoomRowReader,
    selectors: readonly RuntimeStateReadBatchSelector[]
): Promise<readonly RuntimeStateEntryValue<JsonWireValue>[]> {
    const selections = await runtime.readRuntimeStateBatch(selectors);
    return toGroupStateReadBatchLiveSelections(selectors, selections, Date.now()).flatMap(({ entries }) => entries);
}
