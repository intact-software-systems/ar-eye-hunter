import {
    absentArgumentSlot,
    argumentSlotUsesDefault,
    exactArgumentSlot,
    mergeArgumentSlots,
    undefinedArgumentSlot,
    unknownArgumentSlot,
    type ArgumentSlot
} from '../boundary/callables/mutation-argument-slots.ts';
import {
    mutationBoundaryLexicalValuesEqual,
    type LexicalValueResolution,
    type MutationBoundaryLexicalValues
} from '../boundary/lexical/mutation-boundary-lexical-values.ts';
import { evaluateStaticTruth, readExactStaticString, resolveStaticValues } from '../execution/mutation-static-semantics.ts';
import {
    asMutationAstNode,
    asMutationAstNodes,
    readMutationAstName,
    readMutationAstSlots,
    unwrapMutationAstExpression,
    walkMutationAst,
    type MutationAstNode
} from '../mutation-ast.ts';
import { collectRoutingExecutionPaths, withRoutingLexicalOverrides, type RoutingExecutionPath } from './mutation-routing-execution-paths.ts';
import { containsNode } from './mutation-routing-live-ast.ts';

type RoutingArgumentSlot = ArgumentSlot<MutationAstNode>;

interface CallableReference {
    readonly boundSlots: readonly RoutingArgumentSlot[];
}

export function readInvocationLexicalPaths(
    program: MutationAstNode,
    loop: MutationAstNode,
    lexical: MutationBoundaryLexicalValues
): readonly (readonly MutationBoundaryLexicalValues[])[] {
    let callable: MutationAstNode | undefined;
    walkMutationAst(program, (node) => {
        if (isLocalFunction(node) && containsNode(node, loop)) {
            callable = node;
        }
    });
    if (!callable) {
        return [[lexical]];
    }
    const expected = callable;
    const owner = findCallableOwner(program, expected);
    const paths = collectRoutingExecutionPaths<MutationBoundaryLexicalValues>(
        asMutationAstNode(owner.body) ?? owner,
        lexical,
        (call, path) => appendInvocation(call, path, expected),
        mutationBoundaryLexicalValuesEqual
    );
    return paths.map((path) => path.values);
}

function appendInvocation(
    call: MutationAstNode,
    path: RoutingExecutionPath<MutationBoundaryLexicalValues>,
    callable: MutationAstNode
): RoutingExecutionPath<MutationBoundaryLexicalValues> {
    const family = readCallFamily(call, path.lexical);
    if (family === 'bind') {
        return path;
    }
    const callee = unwrapMutationAstExpression(asMutationAstNode(call.callee));
    const target = family === 'call' || family === 'apply' ? asMutationAstNode(callee?.object) : callee;
    const references = resolveCallableReferences(target, callable, path.lexical, new Set());
    if (references.length === 0) {
        return path;
    }
    const slots = resolveCallSlots(call, family, path.lexical);
    const invocations = references.map((reference) => invocationLexical(callable, [...reference.boundSlots, ...slots], path.lexical));
    return { ...path, values: [...path.values, ...invocations] };
}

function resolveCallableReferences(
    value: MutationAstNode | undefined,
    expected: MutationAstNode,
    lexical: MutationBoundaryLexicalValues,
    resolving: Set<string>
): readonly CallableReference[] {
    const node = unwrapMutationAstExpression(value);
    if (node === expected || matchesFunctionIdentifier(node, expected, lexical)) {
        return [{ boundSlots: [] }];
    }
    if (node?.type === 'CallExpression' || node?.type === 'OptionalCallExpression') {
        if (readCallFamily(node, lexical) !== 'bind') {
            return [];
        }
        const callee = asMutationAstNode(node.callee);
        const targets = resolveCallableReferences(asMutationAstNode(callee?.object), expected, lexical, resolving);
        const slots = resolveCallSlots(node, 'bind', lexical);
        return targets.map((target) => ({ boundSlots: [...target.boundSlots, ...slots] }));
    }
    if (node?.type !== 'Identifier') {
        return [];
    }
    const key = lexical.bindings.identifierKey(node);
    if (!key || resolving.has(key)) {
        return [];
    }
    const resolved = lexical.resolveIdentifier(node);
    if (resolved.unresolved || resolved.values.length === 0) {
        return [];
    }
    return resolved.values.flatMap((candidate) => resolveCallableReferences(candidate, expected, lexical, new Set(resolving).add(key)));
}

function invocationLexical(
    callable: MutationAstNode,
    slots: readonly RoutingArgumentSlot[],
    lexical: MutationBoundaryLexicalValues
): MutationBoundaryLexicalValues {
    const overrides = new Map<string, LexicalValueResolution>();
    for (const [index, rawParameter] of asMutationAstNodes(callable.params).entries()) {
        const parameter = unwrapParameter(rawParameter);
        if (parameter?.type !== 'Identifier') {
            continue;
        }
        const slot = slots[index];
        const values = [...(slot?.values ?? [])];
        if (argumentSlotUsesDefault(slot) && rawParameter.type === 'AssignmentPattern') {
            const fallback = asMutationAstNode(rawParameter.right);
            if (fallback) {
                values.push(fallback);
            }
        }
        overrides.set(lexical.bindings.identifierKey(parameter), {
            values: [...new Set(values)],
            unresolved: slot?.unresolved === true || values.length === 0
        });
    }
    return withRoutingLexicalOverrides(lexical, overrides);
}

function resolveCallSlots(
    call: MutationAstNode,
    family: 'apply' | 'bind' | 'call' | 'direct',
    lexical: MutationBoundaryLexicalValues
): readonly RoutingArgumentSlot[] {
    const arguments_ = readMutationAstSlots(call.arguments);
    if (family === 'apply') {
        return resolveArgumentSequence(arguments_[1], lexical, new Set());
    }
    const values = family === 'call' || family === 'bind' ? arguments_.slice(1) : arguments_;
    return resolveDirectSlots(values, lexical);
}

function resolveDirectSlots(
    values: readonly (MutationAstNode | undefined)[],
    lexical: MutationBoundaryLexicalValues
): readonly RoutingArgumentSlot[] {
    return values.flatMap((value) =>
        value?.type === 'SpreadElement'
            ? resolveArgumentSequence(asMutationAstNode(value.argument), lexical, new Set())
            : [resolveArgumentValue(value, lexical)]
    );
}

function resolveArgumentSequence(
    value: MutationAstNode | undefined,
    lexical: MutationBoundaryLexicalValues,
    resolving: Set<string>
): readonly RoutingArgumentSlot[] {
    const node = unwrapMutationAstExpression(value);
    if (!node) {
        return [unknownArgumentSlot()];
    }
    if (node.type === 'ArrayExpression' || node.type === 'TupleExpression') {
        return resolveDirectSlots(readMutationAstSlots(node.elements), lexical);
    }
    if (node.type === 'Identifier') {
        const key = lexical.bindings.identifierKey(node);
        if (!key || resolving.has(key)) {
            return [unknownArgumentSlot()];
        }
        const resolved = lexical.resolveIdentifier(node);
        if (resolved.values.length === 0) {
            return [unknownArgumentSlot()];
        }
        const alternatives = resolved.values.map((candidate) => resolveArgumentSequence(candidate, lexical, new Set(resolving).add(key)));
        return mergeSlotSequences(alternatives, resolved.unresolved);
    }
    if (node.type === 'ConditionalExpression') {
        const truth = evaluateStaticTruth(node.test, lexical);
        if (truth !== undefined) {
            return resolveArgumentSequence(
                asMutationAstNode(truth ? node.consequent : node.alternate),
                lexical,
                resolving
            );
        }
        return mergeSlotSequences([
            resolveArgumentSequence(asMutationAstNode(node.consequent), lexical, new Set(resolving)),
            resolveArgumentSequence(asMutationAstNode(node.alternate), lexical, new Set(resolving))
        ]);
    }
    return [unknownArgumentSlot()];
}

function mergeSlotSequences(
    sequences: readonly (readonly RoutingArgumentSlot[])[],
    unresolved = false
): readonly RoutingArgumentSlot[] {
    const length = Math.max(0, ...sequences.map((sequence) => sequence.length));
    return Array.from({ length }, (_, index) => {
        const merged = mergeArgumentSlots(
            sequences.map((sequence) => sequence[index] ?? absentArgumentSlot())
        );
        return unresolved ? { ...merged, unresolved: true } : merged;
    });
}

function resolveArgumentValue(
    value: MutationAstNode | undefined,
    lexical: MutationBoundaryLexicalValues
): RoutingArgumentSlot {
    if (!value) {
        return absentArgumentSlot();
    }
    const resolved = resolveStaticValues(value, lexical);
    if (
        resolved.values.size === 1 && [...resolved.values][0] === undefined &&
        !resolved.unknownFalsy && !resolved.unknownTruthy
    ) {
        return undefinedArgumentSlot();
    }
    return exactArgumentSlot(value);
}

function readCallFamily(
    call: MutationAstNode,
    lexical: MutationBoundaryLexicalValues
): 'apply' | 'bind' | 'call' | 'direct' {
    const callee = unwrapMutationAstExpression(asMutationAstNode(call.callee));
    if (callee?.type !== 'MemberExpression' && callee?.type !== 'OptionalMemberExpression') {
        return 'direct';
    }
    const method = callee.computed === true
        ? readExactStaticString(callee.property, lexical)
        : readMutationAstName(callee.property);
    return method === 'apply' || method === 'bind' || method === 'call' ? method : 'direct';
}

function findCallableOwner(program: MutationAstNode, callable: MutationAstNode): MutationAstNode {
    let owner = program;
    walkMutationAst(program, (node) => {
        if (node !== callable && isFunction(node) && containsNode(node, callable)) {
            owner = node;
        }
    });
    return owner;
}

function matchesFunctionIdentifier(
    value: MutationAstNode | undefined,
    expected: MutationAstNode,
    lexical: MutationBoundaryLexicalValues
): boolean {
    const expectedId = asMutationAstNode(expected.id);
    return value?.type === 'Identifier' && expectedId?.type === 'Identifier' &&
        lexical.bindings.identifierKey(value) === lexical.bindings.identifierKey(expectedId);
}

function unwrapParameter(parameter: MutationAstNode): MutationAstNode | undefined {
    if (parameter.type === 'AssignmentPattern') {
        return asMutationAstNode(parameter.left);
    }
    if (parameter.type === 'RestElement') {
        return asMutationAstNode(parameter.argument);
    }
    return parameter;
}

function isLocalFunction(node: MutationAstNode): boolean {
    return ['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression'].includes(
        node.type
    );
}

function isFunction(node: MutationAstNode): boolean {
    return isLocalFunction(node) || [
        'ObjectMethod',
        'ClassMethod',
        'ClassPrivateMethod'
    ].includes(node.type);
}
