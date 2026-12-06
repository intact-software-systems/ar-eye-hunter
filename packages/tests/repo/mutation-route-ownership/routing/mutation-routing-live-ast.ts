import {
    readMutationAstName,
    walkMutationAst,
    type MutationAstNode,
    type MutationAstValue
} from '../mutation-ast.ts';
import { findAstNode } from './mutation-routing-call-graph.ts';

export function readBoundNames(value: MutationAstValue): ReadonlySet<string> {
    const names = new Set<string>();
    walkMutationAst(value, (node) => {
        if (node.type === 'Identifier') {
            names.add(readMutationAstName(node));
        }
    });
    return names;
}

export function containsNode(value: MutationAstValue, expected: MutationAstNode): boolean {
    return findAstNode(value, (node) => node === expected) !== undefined;
}

export function isFunction(node: MutationAstNode): boolean {
    return ['ArrowFunctionExpression', 'FunctionExpression'].includes(node.type);
}
