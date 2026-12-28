import type { RuntimeStateReadBatchVersionReader } from '../read-batch/runtime-state-read-batch.ts';
import { readRuntimeStateBatchVersions } from './read-runtime-state-batch-versions.ts';
import {
    readRuntimeStateBatchVersion,
    readRuntimeStateBatchWithVersion,
    type RuntimeStateReadBatchQuery
} from './read-runtime-state-batch.ts';

/** The versioned reads of the runtime state store, all made with the given query. */
export function createRuntimeStateVersionReader(query: RuntimeStateReadBatchQuery): RuntimeStateReadBatchVersionReader {
    const reader: RuntimeStateReadBatchVersionReader = {
        readRuntimeStateBatchVersion: async (selectors) => await readRuntimeStateBatchVersion(query, selectors),
        readRuntimeStateBatchWithVersion: async (selectors) => await readRuntimeStateBatchWithVersion(query, selectors),
        readRuntimeStateBatchVersions: async (selectorGroups) =>
            await readRuntimeStateBatchVersions(reader, selectorGroups)
    };
    return reader;
}
