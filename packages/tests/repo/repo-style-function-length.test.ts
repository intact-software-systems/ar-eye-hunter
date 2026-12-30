import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { findingMagnitude } from '../../../scripts/repo-style-check/finding-magnitude.mjs';
import { scanProductionSources } from '../../../scripts/repo-style-check/repository-scan.mjs';
import { isReviewedDisposition } from '../../../scripts/repo-style-check/reviewed-dispositions.mjs';

const repoRoot = process.cwd();
const approvedFunctionLengths = [
    { file: 'apps/api-v1/src/group-state/to-group-state-command.ts', symbol: 'toGroupStateCommand', approvedLength: 66 },
    {
        file: 'packages/shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts',
        symbol: 'computeFreshGroupMutation',
        approvedLength: 62
    }
] as const;

describe('function length rule', () => {
    it('reports a function above 60 physical lines and accepts one at 60', () => {
        expect(readFunctionLengths(functionSource('atLimit', 60))).toEqual([]);
        expect(readFunctionLengths(functionSource('overLimit', 61))).toEqual([{ symbol: 'overLimit', length: 61 }]);
    });

    it('counts blank lines, comments and a multi-line signature', () => {
        const source = [
            'export function spaced(',
            '    first: string,',
            '    second: string',
            '): void {',
            ...Array.from({ length: 28 }, () => ['', '    // note']).flat(),
            '}'
        ].join('\n');

        expect(readFunctionLengths(source)).toEqual([{ symbol: 'spaced', length: 61 }]);
    });

    it('does not count the documentation comment above a function', () => {
        const source = `/**\n${' * line\n'.repeat(20)} */\n${functionSource('documented', 60)}`;

        expect(readFunctionLengths(source)).toEqual([]);
    });

    it('measures every kind of named function under its own symbol', () => {
        const body = bodyLines(60).join('\n');
        const source = [
            `export const arrow = (): void => {\n${body}\n};`,
            `export const inner = function original(): void {\n${body}\n};`,
            'export class Owner {',
            `    constructor() {\n${body}\n}`,
            `    run(): void {\n${body}\n}`,
            `    get size(): number {\n${body}\n}`,
            `    readonly bound = (): void => {\n${body}\n};`,
            '}',
            `export const port = { send(): void {\n${body}\n} };`
        ].join('\n');

        expect(readFunctionLengths(source).map(({ symbol }) => symbol)).toEqual([
            'arrow',
            'inner',
            'Owner.constructor',
            'Owner.run',
            'Owner.size',
            'Owner.bound',
            'send'
        ]);
    });

    it('leaves suite bodies and other anonymous callbacks out, but measures helpers inside them', () => {
        const source = `describe('suite', () => {\n${functionSource('buildFixture', 61).replace('export ', '')}\n${bodyLines(80).join('\n')}\n});`;

        expect(readFunctionLengths(source)).toEqual([{ symbol: 'buildFixture', length: 61 }]);
    });

    it('is not misled by braces inside strings, templates and regular expressions', () => {
        const source = [
            'export function render(): string {',
            '    const pattern = /[{}]/u;',
            '    const text = `}} ${\'}\'}`;',
            ...bodyLines(57),
            '    return text.replace(pattern, "{");',
            '}'
        ].join('\n');

        expect(readFunctionLengths(source)).toEqual([{ symbol: 'render', length: 62 }]);
    });

    it('measures .mjs tooling and skips ambient declarations', () => {
        const script = `export function run() {\n${bodyLines(60).join('\n')}\n}`;

        expect(readFunctionLengths(script, 'scripts/tool.mjs')).toEqual([{ symbol: 'run', length: 62 }]);
        expect(readFunctionLengths(script, 'packages/example/ambient.d.ts')).toEqual([]);
    });

    it.each(approvedFunctionLengths)('accepts $symbol up to its approved length only', ({ file, symbol, approvedLength }) => {
        const isAccepted = (name: string, length: number, relativeFile: string = file): boolean => {
            const [finding] = scanFunctionLengths(functionSource(name, length), relativeFile);
            return isReviewedDisposition(repoRoot, finding);
        };

        expect(isAccepted(symbol, approvedLength)).toBe(true);
        expect(isAccepted(symbol, approvedLength + 1)).toBe(false);
        expect(isAccepted('neighbor', approvedLength)).toBe(false);
        expect(isAccepted(symbol, approvedLength, 'apps/example/other.ts')).toBe(false);
    });
});

function readFunctionLengths(raw: string, relativeFile = 'packages/example/feature.ts') {
    return scanFunctionLengths(raw, relativeFile).map((finding) => ({
        symbol: finding.symbol,
        length: findingMagnitude(finding)
    }));
}

function scanFunctionLengths(raw: string, relativeFile: string) {
    return scanProductionSources({
        repoRoot,
        sources: [{ file: path.join(repoRoot, relativeFile), raw }],
        options: { layoutOnly: false }
    }).findings.filter(({ ruleId }) => ruleId === 'function.length');
}

function functionSource(name: string, lineCount: number): string {
    return [`export function ${name}(): void {`, ...bodyLines(lineCount - 2), '}'].join('\n');
}

function bodyLines(lineCount: number): readonly string[] {
    return Array.from({ length: lineCount }, (_, index) => `    void ${index};`);
}
