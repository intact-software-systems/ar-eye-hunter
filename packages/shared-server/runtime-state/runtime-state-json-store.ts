import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { decodeJsonWireValue, type JsonWireValue } from '../rallar-system/protocol/json-wire-identity.ts';
import { compareRuntimeStateKeys } from './read-batch/compare-runtime-state-keys.ts';
import type { RuntimeStateReadBatchSelector } from './read-batch/runtime-state-read-batch.ts';
import {
    isRuntimeStateConditionalRepositoryLike,
    type RuntimeStateConditionalDeleteResult,
    type RuntimeStateConditionalRepositoryLike,
    type RuntimeStateConditionalWriteResult,
    type RuntimeStateEntry,
    type RuntimeStateEntryPageOptions,
    type RuntimeStateRepositoryLike
} from './runtime-state-repository.ts';

interface ScopedRef {
    readonly applicationId: string;
    readonly workspaceId?: string;
}

export interface RuntimeStateEntryValue<T> {
    readonly entry: RuntimeStateEntry;
    readonly value: T;
}

export interface RuntimeStateEntryRead<T> {
    readonly value: RuntimeStateEntryValue<T> | undefined;
    readonly expiredEntry: RuntimeStateEntry | undefined;
}

export interface RuntimeStateJsonWriteInput {
    readonly namespace: string;
    readonly key: string;
    readonly value: object;
    readonly expireAtTimestamp: number;
}

export interface RuntimeStateJsonRevisionWriteInput extends RuntimeStateJsonWriteInput {
    readonly expectedRevision: number;
}

export class RuntimeStateJsonStore {
    protected readonly repository: RuntimeStateRepositoryLike;

    constructor(repository: RuntimeStateRepositoryLike) {
        this.repository = repository;
    }

    protected async putValue(
        { namespace, key, value, expireAtTimestamp }: RuntimeStateJsonWriteInput
    ): Promise<void> {
        await this.repository.upsert(
            { namespace, key, value: encodeRuntimeStateJsonValue(value), expireAtTimestamp }
        );
    }

    protected async putValueIfAbsent(
        { namespace, key, value, expireAtTimestamp }: RuntimeStateJsonWriteInput
    ): Promise<RuntimeStateConditionalWriteResult> {
        const repository = this.conditionalRepository();
        const serializedValue = encodeRuntimeStateJsonValue(value);
        return await repository.insertIfAbsent(
            { namespace, key, value: serializedValue, expireAtTimestamp }
        );
    }

    protected async putValueIfRevision(
        { namespace, key, value, expireAtTimestamp, expectedRevision }: RuntimeStateJsonRevisionWriteInput
    ): Promise<RuntimeStateConditionalWriteResult> {
        const repository = this.conditionalRepository();
        const serializedValue = encodeRuntimeStateJsonValue(value);
        return await repository.upsertIfRevision(
            { namespace, key, value: serializedValue, expireAtTimestamp, expectedRevision }
        );
    }

    protected async getJsonValue(
        namespace: string,
        key: string
    ): Promise<JsonWireValue | undefined> {
        return (await this.getJsonEntryValue(namespace, key))?.value;
    }

    protected async listJsonValues(
        namespace: string,
        keyPrefix?: string
    ): Promise<readonly JsonWireValue[]> {
        return (await this.listJsonEntryValues(namespace, keyPrefix))
            .map(({ value }) => value);
    }

    protected async getJsonEntryValue(
        namespace: string,
        key: string
    ): Promise<RuntimeStateEntryValue<JsonWireValue> | undefined> {
        const entry = await this.repository.findEntry(namespace, key);
        if (!entry) {
            return undefined;
        }

        return await this.toLiveJsonEntryValue(namespace, entry);
    }

    protected async getJsonEntryRead(
        namespace: string,
        key: string
    ): Promise<RuntimeStateEntryRead<JsonWireValue>> {
        const entry = await this.repository.findEntry(namespace, key);
        if (!entry) {
            return { value: undefined, expiredEntry: undefined };
        }
        const value = await this.toLiveJsonEntryValue(namespace, entry);
        return value
            ? { value, expiredEntry: undefined }
            : { value: undefined, expiredEntry: entry };
    }

    protected async listJsonEntryValues(
        namespace: string,
        keyPrefix?: string
    ): Promise<readonly RuntimeStateEntryValue<JsonWireValue>[]> {
        return await this.toLiveJsonEntryValues(namespace, await this.listEntries(namespace, keyPrefix));
    }

    /** The live values of the rows one selector selects, in key order. */
    protected async listSelectedJsonEntryValues(
        selector: RuntimeStateReadBatchSelector
    ): Promise<readonly RuntimeStateEntryValue<JsonWireValue>[]> {
        const [selection] = await this.repository.readRuntimeStateBatch([selector]);
        return await this.toLiveJsonEntryValues(selector.namespace, selection.entries);
    }

    protected async listJsonEntryValuesByKeys(
        namespace: string,
        keys: readonly string[]
    ): Promise<readonly RuntimeStateEntryValue<JsonWireValue>[]> {
        if (keys.length === 0) {
            return [];
        }

        const selectors: readonly RuntimeStateReadBatchSelector[] = [...new Set(keys)]
            .sort(compareRuntimeStateKeys)
            .map((key, index) => ({
                selectorId: `key:${index}`,
                kind: 'key',
                namespace,
                key
            }));
        const entries = (await this.repository.readRuntimeStateBatch(selectors))
            .flatMap((selection) => selection.entries);
        return await this.toLiveJsonEntryValues(namespace, entries);
    }

    protected async listEntriesPage(
        namespace: string,
        keyPrefix: string,
        options: RuntimeStateEntryPageOptions
    ): Promise<readonly RuntimeStateEntry[]> {
        const limit = Math.max(1, Math.floor(options.limit));
        return await this.repository.findEntriesByPrefixPage(
            namespace,
            keyPrefix,
            {
                afterKey: options.afterKey,
                limit
            }
        );
    }

    protected async toLiveJsonValues(
        namespace: string,
        entries: readonly RuntimeStateEntry[]
    ): Promise<readonly JsonWireValue[]> {
        const values: JsonWireValue[] = [];

        for (const entry of entries) {
            const value = await this.toLiveJsonValue(namespace, entry);
            if (value !== undefined) {
                values.push(value);
            }
        }

        return values;
    }

    protected async deleteValue(namespace: string, key: string): Promise<void> {
        await this.repository.deleteByKey(namespace, key);
    }

    protected async deleteValueIfRevision(
        namespace: string,
        key: string,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalDeleteResult> {
        return await this.conditionalRepository().deleteIfRevision(
            namespace,
            key,
            expectedRevision
        );
    }

    protected scopeKey(scope: ScopedRef): string {
        return [
            this.toKeyPart('app', scope.applicationId),
            this.toKeyPart('ws', scope.workspaceId)
        ].join(':');
    }

    protected scopeChildPrefix(scope: ScopedRef): string {
        return this.childKeyPrefix(this.scopeKey(scope));
    }

    protected childKeyPrefix(parentKey: string): string {
        return `${parentKey}:`;
    }

    protected idKey(name: string, value: string): string {
        return this.toKeyPart(name, value);
    }

    protected timeKey(timestamp: number): string {
        return String(timestamp).padStart(13, '0');
    }

    protected neverExpireAtTimestamp(): number {
        return NEVER_EXPIRE_AT_TIMESTAMP;
    }

    private async listEntries(
        namespace: string,
        keyPrefix?: string
    ): Promise<readonly RuntimeStateEntry[]> {
        if (keyPrefix === undefined) {
            return await this.repository.findAllEntries(namespace);
        }
        const [selection] = await this.repository.readRuntimeStateBatch([{
            selectorId: 'prefix',
            kind: 'prefix',
            namespace,
            keyPrefix
        }]);
        return selection.entries;
    }

    protected async toLiveJsonEntryValues(
        namespace: string,
        entries: readonly RuntimeStateEntry[]
    ): Promise<readonly RuntimeStateEntryValue<JsonWireValue>[]> {
        const values: RuntimeStateEntryValue<JsonWireValue>[] = [];
        for (const entry of entries) {
            const value = await this.toLiveJsonEntryValue(namespace, entry);
            if (value !== undefined) {
                values.push(value);
            }
        }
        return values;
    }

    protected async toLiveJsonValue(
        namespace: string,
        entry: RuntimeStateEntry
    ): Promise<JsonWireValue | undefined> {
        return (await this.toLiveJsonEntryValue(namespace, entry))?.value;
    }

    protected async toLiveJsonEntryValue(
        _namespace: string,
        entry: RuntimeStateEntry
    ): Promise<RuntimeStateEntryValue<JsonWireValue> | undefined> {
        return entry.expireAtTimestamp > Date.now()
            ? { entry, value: decodeRuntimeStateJsonValue(entry.value) }
            : undefined;
    }

    private conditionalRepository():
        & RuntimeStateRepositoryLike
        & RuntimeStateConditionalRepositoryLike {
        if (!isRuntimeStateConditionalRepositoryLike(this.repository)) {
            throw new Error('A conditional runtime state repository is required');
        }
        return this.repository;
    }

    private toKeyPart(name: string, value?: string): string {
        return `${name}=${encodeURIComponent(value ?? '_')}`;
    }
}

export function encodeRuntimeStateJsonValue(value: object): string {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
        throw new TypeError('Runtime state value cannot be represented as JSON');
    }
    decodeJsonWireValue(JSON.parse(serialized), 'Runtime state value');
    return serialized;
}

/** The write side, `encodeRuntimeStateJsonValue`, is the only producer of stored text and checks it, so a read does not walk it again. */
function decodeRuntimeStateJsonValue(serialized: string): JsonWireValue {
    return JSON.parse(serialized);
}
