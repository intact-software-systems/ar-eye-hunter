import {
    mutationBoundaryLexicalValuesEqual,
    withExecutedMutationBoundaryLexicalWrite,
    withMutationBoundaryLexicalOverrides,
    type LexicalValueResolution,
    type MutationBoundaryLexicalValues
} from '../boundary/lexical/mutation-boundary-lexical-values.ts';
import { executeMutationPaths } from '../execution/mutation-execution-outcomes.ts';
import {
    asMutationAstNode,
    asMutationAstNodes,
    type MutationAstNode,
    type MutationAstValue
} from '../mutation-ast.ts';

export interface RoutingExecutionPath<Value> {
    readonly lexical: MutationBoundaryLexicalValues;
    readonly values: readonly Value[];
}

type RoutingCallVisitor<Value> = (
    call: MutationAstNode,
    path: RoutingExecutionPath<Value>
) => RoutingExecutionPath<Value>;

type RoutingValueEquality<Value> = (left: Value, right: Value) => boolean;

export function collectRoutingExecutionPaths<Value>(
    root: MutationAstNode,
    lexical: MutationBoundaryLexicalValues,
    visitCall: RoutingCallVisitor<Value>,
    valuesEqual: RoutingValueEquality<Value>
): readonly RoutingExecutionPath<Value>[] {
    const paths = executeMutationPaths<RoutingExecutionPath<Value>>(
        root,
        [{ lexical, values: [] }],
        {
            bindLoopValue: withLoopValue,
            lexical: (path) => path.lexical,
            nestedFunctions: 'skip',
            statesEqual: (left, right) => routingExecutionPathsEqual(left, right, valuesEqual),
            visit: (node, path) =>
                node.type === 'CallExpression' || node.type === 'OptionalCallExpression'
                    ? visitCall(node as MutationAstNode, path)
                    : path,
            writeLexical: (node, path) => ({
                ...path,
                lexical: withExecutedMutationBoundaryLexicalWrite(path.lexical, node)
            })
        }
    );
    return paths.map((path) => path.state);
}

function routingExecutionPathsEqual<Value>(
    left: RoutingExecutionPath<Value>,
    right: RoutingExecutionPath<Value>,
    valuesEqual: RoutingValueEquality<Value>
): boolean {
    return mutationBoundaryLexicalValuesEqual(left.lexical, right.lexical) &&
        routingValuesEqual(left.values, right.values, valuesEqual);
}

function routingValuesEqual<Value>(
    left: readonly Value[],
    right: readonly Value[],
    valuesEqual: RoutingValueEquality<Value>
): boolean {
    // Registration evidence is unioned downstream, so order is irrelevant while
    // one-to-one matching conservatively preserves duplicate multiplicity.
    if (left.length !== right.length) {
        return false;
    }
    const unmatched = [...right];
    for (const value of left) {
        const index = unmatched.findIndex((candidate) => valuesEqual(value, candidate));
        if (index < 0) {
            return false;
        }
        unmatched.splice(index, 1);
    }
    return true;
}

export function withRoutingLexicalOverrides(
    lexical: MutationBoundaryLexicalValues,
    overrides: ReadonlyMap<string, LexicalValueResolution>
): MutationBoundaryLexicalValues {
    return withMutationBoundaryLexicalOverrides(lexical, overrides);
}

function withLoopValue<Value>(
    path: RoutingExecutionPath<Value>,
    left: MutationAstValue,
    values: readonly (MutationAstNode | undefined)[],
    unresolved: boolean
): RoutingExecutionPath<Value> {
    const identifier = readLoopIdentifier(left);
    if (!identifier) {
        return path;
    }
    const overrides = new Map<string, LexicalValueResolution>([[
        path.lexical.bindings.identifierKey(identifier),
        { values: values.filter((value): value is MutationAstNode => value !== undefined), unresolved }
    ]]);
    return {
        ...path,
        lexical: withRoutingLexicalOverrides(path.lexical, overrides)
    };
}

function readLoopIdentifier(value: MutationAstValue): MutationAstNode | undefined {
    const node = asMutationAstNode(value);
    if (node?.type === 'VariableDeclaration') {
        return asMutationAstNode(asMutationAstNodes(node.declarations)[0]?.id);
    }
    return node?.type === 'Identifier' ? node : undefined;
}
