import { Temporal as ServerTemporal } from '@js-temporal/polyfill';
import { buildSync } from 'esbuild';
import JSBI from 'jsbi';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

import nativeBigIntJsbi from '@shared-web/page-bundle/native-big-int-jsbi.ts';
import { pageBundleAlias } from '@shared-web/page-bundle/page-bundle-alias.ts';

type DateLibrary = typeof ServerTemporal;
type Calculation = (library: DateLibrary) => { toString(): string; } | string | number | bigint;

const MAX_EPOCH_MS = 8_640_000_000_000_000;
const EDGE_EPOCH_MS = [
    0,
    1,
    -1,
    999,
    -999,
    1_000,
    -1_000,
    1_766_685_600_123,
    -62_135_596_800_001,
    MAX_EPOCH_MS,
    -MAX_EPOCH_MS
];
const UNITS = ['nanosecond', 'microsecond', 'millisecond', 'second', 'minute', 'hour'] as const;
const ROUNDING_MODES = [
    'ceil',
    'floor',
    'expand',
    'trunc',
    'halfCeil',
    'halfFloor',
    'halfExpand',
    'halfTrunc',
    'halfEven'
] as const;

const TWO_VALUE_FUNCTIONS = [
    'add',
    'subtract',
    'multiply',
    'divide',
    'remainder',
    'equal',
    'lessThan',
    'lessThanOrEqual',
    'greaterThan',
    'greaterThanOrEqual'
] as const;
const BIG_INTEGER_TEXTS = ['0', '1', '-1', '7', '-7', '1000', '-1000', '8640000000000000000001', '-8640000000000000000001'];

let pageTemporal: DateLibrary;
let pageModules: readonly string[];

// Servers keep jsbi and pages take the browser's BigInt, and the two exchange times (D1364).
describe('the date library in a page against the one on a server', () => {
    beforeAll(async () => {
        ({ pageTemporal, pageModules } = await importPageDateLibrary());
    });

    it('calculates without jsbi', () => {
        expect(pageModules).not.toContainEqual(expect.stringContaining('/jsbi/'));
    });

    it('writes and reads the same text for the same instant', () => {
        for (const epochMs of toEpochSamples(400)) {
            const serverText = ServerTemporal.Instant.fromEpochMilliseconds(epochMs).toString();
            const pageText = pageTemporal.Instant.fromEpochMilliseconds(epochMs).toString();

            expect(pageText).toBe(serverText);
            expect(pageTemporal.Instant.from(serverText).epochMilliseconds).toBe(epochMs);
            expect(ServerTemporal.Instant.from(pageText).epochMilliseconds).toBe(epochMs);
            expect(JSON.stringify(pageTemporal.Instant.from(serverText))).toBe(JSON.stringify(serverText));
        }
    });

    it('calculates the same with negative, zero and very large values', () => {
        const samples = toEpochSamples(400);
        samples.forEach((epochMs, index) => {
            const other = samples[(index * 7 + 3) % samples.length]!;
            const amount = { seconds: Math.trunc(other / 1_000_000), milliseconds: Math.trunc(other / 1_000_000) % 997 };
            const instant = (library: DateLibrary) => library.Instant.fromEpochMilliseconds(epochMs);

            expectSame((library) => instant(library).epochNanoseconds);
            expectSame((library) => instant(library).add(amount));
            expectSame((library) => instant(library).subtract(library.Duration.from(amount)));
            expectSame((library) => library.Instant.compare(instant(library), library.Instant.fromEpochMilliseconds(other)));
            expectSame((library) => instant(library).equals(library.Instant.fromEpochMilliseconds(epochMs)) ? 'equal' : 'not');
            expectSame((library) => library.Duration.compare(amount, { milliseconds: other % 1_000_003 }));
            expectSame((library) => instant(library).toZonedDateTimeISO('UTC').toPlainDateTime());
        });
    });

    it('rounds a division the same in every unit and mode', () => {
        toEpochSamples(60).forEach((epochMs, index) => {
            const nanoseconds = [1, 499, 500, 501, -1, -500, 1_500, -2_500][index % 8]!;
            for (const smallestUnit of UNITS) {
                expectSame((library) => library.Duration.from({ milliseconds: epochMs % 1e10, nanoseconds: 0 }).total(smallestUnit));
                for (const roundingMode of ROUNDING_MODES) {
                    expectSame((library) => library.Instant.fromEpochMilliseconds(epochMs).add({ nanoseconds }).round({ smallestUnit, roundingMode }));
                    expectSame((library) =>
                        library.Instant.fromEpochMilliseconds(epochMs).until(
                            library.Instant.fromEpochMilliseconds(0),
                            { largestUnit: 'hour', smallestUnit, roundingMode }
                        )
                    );
                }
            }
        });
    });

    it('refuses the same values with the same words', () => {
        const refused: readonly Calculation[] = [
            (library) => library.Instant.fromEpochMilliseconds(MAX_EPOCH_MS + 1),
            (library) => library.Instant.fromEpochMilliseconds(1.5),
            (library) => library.Instant.fromEpochMilliseconds(Number.NaN),
            (library) => library.Instant.fromEpochMilliseconds(MAX_EPOCH_MS).add({ nanoseconds: 1 }),
            (library) => library.Instant.from('2026-12-25T18:00:00'),
            (library) => library.Instant.from('not a time'),
            (library) => new library.Instant(1n << 80n),
            (library) => library.Duration.from({ seconds: 1, milliseconds: -1 }),
            (library) => library.Duration.from({ seconds: Number.MAX_VALUE })
        ];
        for (const calculation of refused) {
            expect(toOutcome(ServerTemporal, calculation)).toMatch(/^(Range|Type)Error: /);
            expectSame(calculation);
        }
    });
});

// The library reaches some comparisons with equal values too rarely for the calculations above to show a wrong one.
describe('the native module against jsbi', () => {
    it.each(TWO_VALUE_FUNCTIONS)('answers %s the same for every pair', (name) => {
        for (const left of BIG_INTEGER_TEXTS) {
            for (const right of BIG_INTEGER_TEXTS) {
                const native = readText(() => nativeBigIntJsbi[name](nativeBigIntJsbi.BigInt(left), nativeBigIntJsbi.BigInt(right)));
                const packaged = readText(() => JSBI[name](JSBI.BigInt(left), JSBI.BigInt(right)));
                expect(native, `${name}(${left}, ${right})`).toBe(packaged);
            }
        }
    });

    it('converts and negates the same', () => {
        for (const text of BIG_INTEGER_TEXTS) {
            expect(nativeBigIntJsbi.toNumber(nativeBigIntJsbi.BigInt(text))).toBe(JSBI.toNumber(JSBI.BigInt(text)));
            expect(nativeBigIntJsbi.unaryMinus(nativeBigIntJsbi.BigInt(text)).toString())
                .toBe(JSBI.unaryMinus(JSBI.BigInt(text)).toString());
        }
    });
});

function expectSame(calculation: Calculation): void {
    expect(toOutcome(pageTemporal, calculation)).toBe(toOutcome(ServerTemporal, calculation));
}

function toOutcome(library: DateLibrary, calculation: Calculation): string {
    return readText(() => calculation(library));
}

/** The answer's text, or the error's: both are what a caller sees. */
function readText(answer: () => { toString(): string; } | string | number | bigint | boolean): string {
    try {
        return answer().toString();
    }
    catch (error) {
        return String(error);
    }
}

/** The edge values, then values from a fixed seed: every fifth over the whole range, the others near today's times. */
function toEpochSamples(count: number): readonly number[] {
    const samples = [...EDGE_EPOCH_MS];
    let state = 1364;
    while (samples.length < count) {
        state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
        const share = state / 0x1_0000_0000 * 2 - 1;
        samples.push(Math.trunc(share * (samples.length % 5 === 0 ? MAX_EPOCH_MS : 4_000_000_000_000)));
    }
    return samples;
}

async function importPageDateLibrary(): Promise<{ pageTemporal: DateLibrary; pageModules: readonly string[]; }> {
    const { outputFiles, metafile } = buildSync({
        stdin: {
            contents: `export { Temporal } from '@js-temporal/polyfill';`,
            resolveDir: path.resolve(import.meta.dirname, '../../../shared-web')
        },
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        alias: pageBundleAlias,
        write: false,
        metafile: true
    });
    const script = Buffer.from(outputFiles[0]!.contents).toString('base64');
    const page: { readonly Temporal: DateLibrary; } = await import(`data:text/javascript;base64,${script}`);
    return { pageTemporal: page.Temporal, pageModules: Object.keys(metafile.inputs) };
}
