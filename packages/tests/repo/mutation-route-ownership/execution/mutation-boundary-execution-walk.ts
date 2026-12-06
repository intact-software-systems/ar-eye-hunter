import {
    mutationBoundaryLexicalValuesEqual,
    withExecutedMutationBoundaryLexicalWrite,
    type MutationBoundaryLexicalValues
} from '../boundary/lexical/mutation-boundary-lexical-values.ts';
import type { MutationAstNode } from '../mutation-ast.ts';
import { executeMutationPaths } from './mutation-execution-outcomes.ts';
import type { ExecutionBranch } from './mutation-execution-path-state.ts';

export type { ExecutionBranch } from './mutation-execution-path-state.ts';

export interface ExecutionWalkOptions {
    readonly lexical?: MutationBoundaryLexicalValues;
    readonly nestedFunctions?: 'include' | 'skip';
}

export interface ExecutionVisitContext {
    readonly branches: readonly ExecutionBranch[];
    readonly conditional: boolean;
}

export function walkExecution(
    value: MutationAstNode,
    visit: (node: MutationAstNode, context: ExecutionVisitContext) => void,
    options: ExecutionWalkOptions = {}
): void {
    executeMutationPaths(value, [options.lexical], {
        lexical: (lexical) => lexical,
        nestedFunctions: options.nestedFunctions ?? 'skip',
        statesEqual: mutationBoundaryLexicalValuesEqual,
        visit: (node, lexical, context) => {
            visit(node as MutationAstNode, context);
            return lexical;
        },
        writeLexical: (node, lexical) => lexical ? withExecutedMutationBoundaryLexicalWrite(lexical, node) : lexical
    });
}

export function walkReachableAst(
    value: MutationAstNode,
    visit: (node: MutationAstNode, context: ExecutionVisitContext) => void,
    options: Omit<ExecutionWalkOptions, 'nestedFunctions'> = {}
): void {
    walkExecution(value, visit, { ...options, nestedFunctions: 'include' });
}

export function isCall(node: MutationAstNode): boolean {
    return node.type === 'CallExpression' || node.type === 'OptionalCallExpression';
}

export function readPosition(node: MutationAstNode): number {
    return typeof node.start === 'number' ? node.start : Number.MAX_SAFE_INTEGER;
}
