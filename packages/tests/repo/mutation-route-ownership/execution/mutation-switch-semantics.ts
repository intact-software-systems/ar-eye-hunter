import type { MutationBoundaryLexicalValues } from '../boundary/lexical/mutation-boundary-lexical-values.ts';
import { asMutationAstNodes, type MutationAstValue } from '../mutation-ast.ts';
import { resolveStaticValues, type StaticLiteral, type StaticPrimitive } from './mutation-static-semantics.ts';

export interface SwitchEntryResolution {
    readonly entryIndices: readonly number[];
    readonly noMatchPossible: boolean;
}

export function resolveSwitchEntries(
    discriminant: MutationAstValue,
    rawCases: MutationAstValue,
    lexical?: MutationBoundaryLexicalValues
): SwitchEntryResolution {
    const cases = asMutationAstNodes(rawCases);
    const exact = exactStaticValue(discriminant, lexical);
    if (exact.found) {
        const matchingIndex = cases.findIndex((candidate) => candidate.test && staticValueEquals(candidate.test, exact.value, lexical));
        const defaultIndex = cases.findIndex((candidate) => !candidate.test);
        const entryIndex = matchingIndex >= 0 ? matchingIndex : defaultIndex;
        return {
            entryIndices: entryIndex >= 0 ? [entryIndex] : [],
            noMatchPossible: entryIndex < 0
        };
    }
    const defaultIndex = cases.findIndex((candidate) => !candidate.test);
    return {
        entryIndices: cases.map((_, index) => index),
        noMatchPossible: defaultIndex < 0
    };
}

function staticValueEquals(
    value: MutationAstValue,
    expected: StaticPrimitive,
    lexical: MutationBoundaryLexicalValues | undefined
): boolean {
    const resolution = resolveStaticValues(value, lexical);
    return resolution.values.size === 1 && [...resolution.values][0] === expected &&
        !resolution.unknownFalsy && !resolution.unknownTruthy;
}

function exactStaticValue(
    value: MutationAstValue,
    lexical: MutationBoundaryLexicalValues | undefined
): StaticLiteral {
    const resolution = resolveStaticValues(value, lexical);
    return resolution.values.size === 1 &&
            !resolution.unknownFalsy && !resolution.unknownTruthy
        ? { found: true, value: [...resolution.values][0] }
        : { found: false };
}
