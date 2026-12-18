import { describe, expect, it } from 'vitest';

import { computeQueueWriteFacts } from '../../../../scripts/direct-write-check/queue-write-facts.mjs';
import { createDirectWriteFixture } from './direct-write-check-fixture.ts';

const QUEUE_SOURCES = {
    'packages/shared/queuebox/queue-box-types.ts': `
        export interface ResourceEntry { readonly key: string; }
        export interface EnqueueResourceEntryController {
            enqueueIfAbsent(entry: ResourceEntry): Promise<ResourceEntry>;
            replaceIfObserved(expected: ResourceEntry, replacement: ResourceEntry): Promise<ResourceEntry | null>;
            findByKey(key: string): Promise<ResourceEntry | undefined>;
        }
        export interface DequeueResourceEntryRepository {
            reserveEntries(limit: number): Promise<readonly ResourceEntry[]>;
            releaseEntries(entries: readonly ResourceEntry[]): Promise<void>;
        }
    `,
    'packages/shared-server/queuebox/postgres/p-sql-queue-box.ts': `
        import type { EnqueueResourceEntryController, ResourceEntry } from '../../../shared/queuebox/queue-box-types.ts';
        export declare class PSqlQueueBox implements EnqueueResourceEntryController {
            enqueueIfAbsent(entry: ResourceEntry): Promise<ResourceEntry>;
            setItem(key: string, entry: ResourceEntry, options: object): Promise<void>;
            removeItem(key: string): Promise<void>;
            deleteExpired(): Promise<number>;
            renewReservations(observed: readonly ResourceEntry[]): Promise<Map<string, ResourceEntry>>;
            replaceIfObserved(expected: ResourceEntry, replacement: ResourceEntry): Promise<ResourceEntry | null>;
            findByKey(key: string): Promise<ResourceEntry | undefined>;
        }
    `,
    'packages/shared/alm/work/al-work-queue-port.ts': `
        import type { ResourceEntry } from '../../queuebox/queue-box-types.ts';
        export interface ALWorkQueuePort {
            retainIfAbsent(entry: ResourceEntry): Promise<ResourceEntry>;
            claim(input: { readonly maxCount: number }): Promise<readonly ResourceEntry[]>;
            claimObserved(entries: readonly ResourceEntry[]): Promise<readonly ResourceEntry[]>;
            finalizeExhausted(maxCount: number): Promise<readonly ResourceEntry[]>;
            releaseAll(claims: readonly ResourceEntry[]): Promise<void>;
            renewAll(leases: readonly ResourceEntry[]): Promise<ReadonlyMap<string, ResourceEntry>>;
            readEntry(key: string): Promise<ResourceEntry | undefined>;
        }
    `
} as const;
const ROUTE_PATH = 'apps/api-v1/src/routes/display/register-display-routes.ts';

describe('queue write facts', () => {
    it('records each owner that writes, claims or releases queue rows through a queue-typed receiver, by method', () => {
        const facts = computeFixtureFacts(`
            import type { DequeueResourceEntryRepository, ResourceEntry } from '../../../../../packages/shared/queuebox/queue-box-types.ts';
            import type { PSqlQueueBox } from '../../../../../packages/shared-server/queuebox/postgres/p-sql-queue-box.ts';
            export class DisplayRoutes {
                constructor(private readonly outbox: PSqlQueueBox, private readonly work: DequeueResourceEntryRepository) {}
                async onPost(entry: ResourceEntry): Promise<void> {
                    await this.outbox.enqueueIfAbsent(entry);
                    await this.outbox.replaceIfObserved(entry, entry);
                    await this.outbox.enqueueIfAbsent(entry);
                }
                async onDrain(): Promise<void> {
                    await this.work.releaseEntries(await this.work.reserveEntries(10));
                }
            }
        `);

        expect(facts).toEqual([
            { id: `${ROUTE_PATH}#DisplayRoutes.onDrain`, count: 2, methods: ['releaseEntries', 'reserveEntries'] },
            { id: `${ROUTE_PATH}#DisplayRoutes.onPost`, count: 3, methods: ['enqueueIfAbsent', 'replaceIfObserved'] }
        ]);
    });

    it('records a call on a Pick of a queue contract, and the row writes setItem, removeItem, deleteExpired and renewReservations', () => {
        const facts = computeFixtureFacts(`
            import type { EnqueueResourceEntryController, ResourceEntry } from '../../../../../packages/shared/queuebox/queue-box-types.ts';
            import type { PSqlQueueBox } from '../../../../../packages/shared-server/queuebox/postgres/p-sql-queue-box.ts';
            export async function onClockArm(
                outbox: Pick<EnqueueResourceEntryController, 'enqueueIfAbsent'>,
                entry: ResourceEntry
            ): Promise<void> {
                await outbox.enqueueIfAbsent(entry);
            }
            export async function onDisplay(queue: PSqlQueueBox, entry: ResourceEntry): Promise<void> {
                await queue.setItem(entry.key, entry, {});
                await queue.removeItem(entry.key);
                await queue.deleteExpired();
                await queue.renewReservations([entry]);
            }
        `);

        expect(facts).toEqual([
            { id: `${ROUTE_PATH}#onClockArm`, count: 1, methods: ['enqueueIfAbsent'] },
            { id: `${ROUTE_PATH}#onDisplay`, count: 4, methods: ['deleteExpired', 'removeItem', 'renewReservations', 'setItem'] }
        ]);
    });

    it('records each owner that retains, claims, renews or releases work through the ALM work-queue port, or a Pick of it', () => {
        const facts = computeFixtureFacts(`
            import type { ResourceEntry } from '../../../../../packages/shared/queuebox/queue-box-types.ts';
            import type { ALWorkQueuePort } from '../../../../../packages/shared/alm/work/al-work-queue-port.ts';
            export class DisplayWork {
                constructor(private readonly port: ALWorkQueuePort) {}
                async onFrame(entry: ResourceEntry): Promise<void> {
                    await this.port.readEntry(entry.key);
                    await this.port.retainIfAbsent(entry);
                }
                async onDrain(): Promise<void> {
                    await this.port.releaseAll(await this.port.claim({ maxCount: 10 }));
                    await this.port.finalizeExhausted(10);
                }
                async onHold(entry: ResourceEntry): Promise<void> {
                    await this.port.renewAll([entry]);
                }
            }
            export async function onNotice(
                port: Pick<ALWorkQueuePort, 'claimObserved'>,
                entry: ResourceEntry
            ): Promise<void> {
                await port.claimObserved([entry]);
            }
        `);

        expect(facts).toEqual([
            {
                id: `${ROUTE_PATH}#DisplayWork.onDrain`,
                count: 3,
                methods: ['claim', 'finalizeExhausted', 'releaseAll']
            },
            { id: `${ROUTE_PATH}#DisplayWork.onFrame`, count: 1, methods: ['retainIfAbsent'] },
            { id: `${ROUTE_PATH}#DisplayWork.onHold`, count: 1, methods: ['renewAll'] },
            { id: `${ROUTE_PATH}#onNotice`, count: 1, methods: ['claimObserved'] }
        ]);
    });

    it('ignores a queue read, a method of that name on another type, and a call through a port declared elsewhere', () => {
        const facts = computeFixtureFacts(`
            import type { ResourceEntry } from '../../../../../packages/shared/queuebox/queue-box-types.ts';
            import type { PSqlQueueBox } from '../../../../../packages/shared-server/queuebox/postgres/p-sql-queue-box.ts';
            interface DisplayWorkPort { enqueueIfAbsent(entry: ResourceEntry): Promise<ResourceEntry>; }
            class SendQueue { enqueue(value: string): void { void value; } }
            export async function onDisplay(outbox: PSqlQueueBox, port: DisplayWorkPort, entry: ResourceEntry): Promise<void> {
                await outbox.findByKey(entry.key);
                await port.enqueueIfAbsent(entry);
                new SendQueue().enqueue('frame');
            }
        `);

        expect(facts).toEqual([]);
    });
});

function computeFixtureFacts(routeSource: string) {
    const { project, scope } = createDirectWriteFixture({ ...QUEUE_SOURCES, [ROUTE_PATH]: routeSource });
    return computeQueueWriteFacts(project, scope);
}
