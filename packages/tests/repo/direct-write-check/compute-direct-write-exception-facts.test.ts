import { describe, expect, it } from 'vitest';

import { computeDirectWriteExceptionFacts } from '../../../../scripts/direct-write-check/compute-direct-write-exception-facts.mjs';
import { createDirectWriteFixture } from './direct-write-check-fixture.ts';

const RECORD_PATH = 'packages/shared/alm/example/al-example-record.ts';
const AGGREGATION_PATH = 'packages/shared/services/example-aggregation.ts';
const WRITE_OWNER = `${RECORD_PATH}#ALExampleRecord.writeConfirmation`;
const COUNT_OWNER = `${RECORD_PATH}#ALExampleRecord.count`;
const PORT_SOURCES = {
    'packages/shared/alm/al-admission-backend.ts': `
        export interface ALAdmissionReadContext {
            read(key: string): Promise<unknown>;
            list(prefix: string): Promise<readonly unknown[]>;
        }
        export interface ALAdmissionWriteContext extends ALAdmissionReadContext {
            set(key: string, value: unknown): Promise<void>;
            remove(key: string): Promise<void>;
        }
        export interface ALAdmissionBackend extends ALAdmissionReadContext {
            write<T>(operation: (transaction: ALAdmissionWriteContext) => Promise<T>): Promise<T>;
        }
    `,
    'packages/shared/alm/al-admission-work-backend.ts': `
        import type { ALAdmissionBackend } from './al-admission-backend.ts';
        export interface ALAdmissionWorkBackend extends ALAdmissionBackend {
            readonly topic: string;
        }
    `
} as const;
const RECORD_SOURCE = `
    import type { ALAdmissionWriteContext } from '../al-admission-backend.ts';
    import type { ALAdmissionWorkBackend } from '../al-admission-work-backend.ts';
    export class ALExampleRecord {
        constructor(private readonly backend: ALAdmissionWorkBackend, private readonly nowMs: () => number) {}
        async count(id: string): Promise<'refuse' | 'write'> {
            return (await this.writeConfirmation(id, 'refuse')) === 'refuse' ? 'refuse' : 'write';
        }
        async countAhead(id: string): Promise<string> {
            return await this.writeConfirmation(id, 'write');
        }
        private writeConfirmation(id: string, whenAbsent: 'refuse'): Promise<string>;
        private writeConfirmation(id: string, whenAbsent: 'write'): Promise<string>;
        private async writeConfirmation(id: string, whenAbsent: 'refuse' | 'write'): Promise<string> {
            const nowMs = this.nowMs();
            const written = await this.writeUnlessConflict(async (transaction: ALAdmissionWriteContext) => {
                if ((await transaction.read(id)) === undefined) {
                    await transaction.set(id, nowMs);
                }
                return whenAbsent;
            });
            return written ?? String(await this.backend.read(id));
        }
        private async writeUnlessConflict<T>(
            operation: (transaction: ALAdmissionWriteContext) => Promise<T>
        ): Promise<T | undefined> {
            return await this.backend.write(operation);
        }
    }
`;
const AGGREGATION_SOURCE = `
    import { ALExampleRecord } from '../alm/example/al-example-record.ts';
    class LineCounter { count(id: string): string { return id; } }
    export class ExampleAggregation {
        readonly #record: ALExampleRecord;
        private readonly counter = new LineCounter();
        constructor(record: ALExampleRecord) { this.#record = record; }
        async acceptAck(id: string): Promise<void> {
            await this.#record.count(id);
            this.counter.count(id);
        }
    }
`;

describe('direct-write exception facts', () => {
    // `count` answers a union, so the checker resolves its call sites to a transient symbol of the same declaration.
    it('finds each owner\'s callers by symbol, its own methods it calls, and its calls on the admission ports', () => {
        const facts = computeFixtureFacts([WRITE_OWNER, COUNT_OWNER], {
            [RECORD_PATH]: RECORD_SOURCE,
            [AGGREGATION_PATH]: AGGREGATION_SOURCE
        });

        expect(facts).toEqual([
            {
                id: COUNT_OWNER,
                declared: true,
                callers: [`${AGGREGATION_PATH}#ExampleAggregation.acceptAck`],
                selfCalls: ['writeConfirmation'],
                portCalls: {}
            },
            {
                id: WRITE_OWNER,
                declared: true,
                callers: [`${RECORD_PATH}#ALExampleRecord.count`, `${RECORD_PATH}#ALExampleRecord.countAhead`],
                selfCalls: ['writeUnlessConflict'],
                portCalls: { read: 2, set: 1 }
            }
        ]);
    });

    it('sees a new caller, a new call of the class\'s own method, and an owner that is gone', () => {
        const widened = RECORD_SOURCE
            .replace('const nowMs = this.nowMs();', 'const nowMs = this.nowMs();\n            await this.readHead(id);')
            .replace(
                'private async writeUnlessConflict',
                'async recount(id: string): Promise<string> { return await this.count(id); }\n' +
                    '        private async readHead(id: string): Promise<unknown> { return await this.backend.read(id); }\n' +
                    '        private async writeUnlessConflict'
            );
        const gone = `${RECORD_PATH}#ALExampleRecord.writeHead`;

        const facts = computeFixtureFacts([WRITE_OWNER, COUNT_OWNER, gone], {
            [RECORD_PATH]: widened,
            [AGGREGATION_PATH]: AGGREGATION_SOURCE
        });

        expect(facts.map((fact) => [fact.id, fact.declared, fact.callers, fact.selfCalls])).toEqual([
            [
                COUNT_OWNER,
                true,
                [`${RECORD_PATH}#ALExampleRecord.recount`, `${AGGREGATION_PATH}#ExampleAggregation.acceptAck`],
                ['writeConfirmation']
            ],
            [
                WRITE_OWNER,
                true,
                [`${RECORD_PATH}#ALExampleRecord.count`, `${RECORD_PATH}#ALExampleRecord.countAhead`],
                ['readHead', 'writeUnlessConflict']
            ],
            [gone, false, undefined, undefined]
        ]);
    });
});

interface ExceptionWriteFact {
    readonly id: string;
    readonly declared: boolean;
    readonly callers?: readonly string[];
    readonly selfCalls?: readonly string[];
}

function computeFixtureFacts(
    owners: readonly string[],
    sources: Readonly<Record<string, string>>
): readonly ExceptionWriteFact[] {
    const { project, scope } = createDirectWriteFixture({ ...PORT_SOURCES, ...sources });
    return computeDirectWriteExceptionFacts(project, { ...scope, exceptionWriteOwners: owners });
}
