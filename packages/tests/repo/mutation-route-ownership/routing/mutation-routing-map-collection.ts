import type { MutationBoundaryLexicalValues } from '../boundary/lexical/mutation-boundary-lexical-values.ts';
import { readExactStaticString } from '../execution/mutation-static-semantics.ts';
import {
    asMutationAstNode,
    asMutationAstNodes,
    readMutationAstName,
    readMutationAstNumber,
    unwrapMutationAstExpression,
    type MutationAstNode
} from '../mutation-ast.ts';
import { isProvenGlobalBuiltin } from './mutation-routing-lexical-evaluation.ts';
import { knownRegistrationTypes, UNKNOWN_REGISTRATION_TYPES, type RegistrationTypeCollection } from './mutation-routing-registration-predicate.ts';

type RegistrationCollectionEvaluator = (
    value: MutationAstNode | undefined
) => RegistrationTypeCollection;

interface MapEntry {
    readonly key: RegistrationTypeCollection;
    readonly value: RegistrationTypeCollection;
}

type MapAlternative = ReadonlyMap<string, MapEntry>;

export function evaluateMapProjection(
    method: string,
    source: MutationAstNode | undefined,
    lexical: MutationBoundaryLexicalValues,
    evaluate: RegistrationCollectionEvaluator
): RegistrationTypeCollection | undefined {
    if (!['keys', 'values', 'entries'].includes(method)) {
        return undefined;
    }
    const alternatives = resolveMap(source, lexical, evaluate, new Set());
    if (alternatives === undefined) {
        return undefined;
    }
    if (alternatives === null || method === 'entries') {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    return projectAlternatives(alternatives, method === 'keys' ? 0 : 1);
}

export function evaluateMapEntriesProjection(
    source: MutationAstNode | undefined,
    callback: MutationAstNode | undefined,
    lexical: MutationBoundaryLexicalValues,
    evaluate: RegistrationCollectionEvaluator
): RegistrationTypeCollection | undefined {
    const entriesCall = readSpreadEntriesCall(source);
    if (!entriesCall) {
        return undefined;
    }
    const callee = asMutationAstNode(entriesCall.callee);
    const alternatives = resolveMap(
        asMutationAstNode(callee?.object),
        lexical,
        evaluate,
        new Set()
    );
    if (alternatives === undefined) {
        return undefined;
    }
    const projection = readEntryProjection(callback);
    if (alternatives === null || projection === undefined) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    return projectAlternatives(alternatives, projection);
}

export function readStaticCollectionMethod(
    callee: MutationAstNode | undefined,
    lexical: MutationBoundaryLexicalValues
): string {
    if (
        callee?.type !== 'MemberExpression' &&
        callee?.type !== 'OptionalMemberExpression'
    ) {
        return '';
    }
    if (callee.computed !== true) {
        return readMutationAstName(callee.property);
    }
    return resolveStaticString(asMutationAstNode(callee.property), lexical, new Set());
}

function resolveMap(
    value: MutationAstNode | undefined,
    lexical: MutationBoundaryLexicalValues,
    evaluate: RegistrationCollectionEvaluator,
    resolving: Set<string>
): readonly MapAlternative[] | null | undefined {
    const node = unwrapMutationAstExpression(value);
    if (node?.type === 'Identifier') {
        const key = lexical.bindings.identifierKey(node);
        if (resolving.has(key)) {
            return null;
        }
        const resolved = lexical.resolveIdentifier(node);
        if (resolved.unresolved || resolved.values.length !== 1) {
            return undefined;
        }
        return resolveMap(
            resolved.values[0],
            lexical,
            evaluate,
            new Set(resolving).add(key)
        );
    }
    if (node?.type === 'ConditionalExpression') {
        const left = resolveMap(
            asMutationAstNode(node.consequent),
            lexical,
            evaluate,
            resolving
        );
        const right = resolveMap(
            asMutationAstNode(node.alternate),
            lexical,
            evaluate,
            resolving
        );
        if (left === undefined || right === undefined) {
            return undefined;
        }
        if (left === null || right === null) {
            return null;
        }
        return [...left, ...right];
    }
    if (
        node?.type !== 'NewExpression' ||
        !isProvenGlobalBuiltin(asMutationAstNode(node.callee), 'Map', lexical)
    ) {
        return undefined;
    }
    return resolveEntryAlternatives(
        asMutationAstNodes(node.arguments)[0],
        lexical,
        evaluate,
        resolving
    );
}

function resolveEntryAlternatives(
    value: MutationAstNode | undefined,
    lexical: MutationBoundaryLexicalValues,
    evaluate: RegistrationCollectionEvaluator,
    resolving: Set<string>
): readonly MapAlternative[] | null {
    const node = unwrapMutationAstExpression(value);
    if (node?.type === 'Identifier') {
        const key = lexical.bindings.identifierKey(node);
        if (resolving.has(key)) {
            return null;
        }
        const resolved = lexical.resolveIdentifier(node);
        return !resolved.unresolved && resolved.values.length === 1
            ? resolveEntryAlternatives(
                resolved.values[0],
                lexical,
                evaluate,
                new Set(resolving).add(key)
            )
            : null;
    }
    if (node?.type === 'ConditionalExpression') {
        const test = unwrapMutationAstExpression(asMutationAstNode(node.test));
        if (test?.type === 'BooleanLiteral') {
            return resolveEntryAlternatives(
                asMutationAstNode(test.value === true ? node.consequent : node.alternate),
                lexical,
                evaluate,
                resolving
            );
        }
        const left = resolveEntryAlternatives(
            asMutationAstNode(node.consequent),
            lexical,
            evaluate,
            resolving
        );
        const right = resolveEntryAlternatives(
            asMutationAstNode(node.alternate),
            lexical,
            evaluate,
            resolving
        );
        return left === null || right === null ? null : [...left, ...right];
    }
    if (node?.type !== 'ArrayExpression' && node?.type !== 'TupleExpression') {
        return null;
    }
    const entries = new Map<string, MapEntry>();
    for (const candidate of asMutationAstNodes(node.elements)) {
        const tuple = unwrapMutationAstExpression(candidate);
        if (
            tuple?.type !== 'ArrayExpression' &&
            tuple?.type !== 'TupleExpression'
        ) {
            return null;
        }
        const [keyNode, valueNode] = asMutationAstNodes(tuple.elements);
        const key = evaluate(keyNode);
        const keyName = key.kind === 'known' && key.types.size === 1 ? [...key.types][0] : '';
        if (!keyName || !valueNode) {
            return null;
        }
        entries.set(keyName, { key, value: evaluate(valueNode) });
    }
    return [entries];
}

function projectAlternatives(
    alternatives: readonly MapAlternative[],
    projection: 0 | 1
): RegistrationTypeCollection {
    if (alternatives.length === 0) {
        return knownRegistrationTypes([]);
    }
    const projected = alternatives.map((alternative) => {
        const types = new Set<string>();
        for (const entry of alternative.values()) {
            const collection = projection === 0 ? entry.key : entry.value;
            if (collection.kind === 'unknown') {
                return undefined;
            }
            for (const type of collection.types) {
                types.add(type);
            }
        }
        return types;
    });
    if (projected.some((types) => types === undefined)) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const guaranteed = new Set(projected[0]);
    for (const types of projected.slice(1)) {
        for (const type of guaranteed) {
            if (!types!.has(type)) {
                guaranteed.delete(type);
            }
        }
    }
    return knownRegistrationTypes(guaranteed);
}

function readSpreadEntriesCall(
    value: MutationAstNode | undefined
): MutationAstNode | undefined {
    const node = unwrapMutationAstExpression(value);
    if (node?.type !== 'ArrayExpression') {
        return undefined;
    }
    const elements = asMutationAstNodes(node.elements);
    if (elements.length !== 1 || elements[0]?.type !== 'SpreadElement') {
        return undefined;
    }
    const call = unwrapMutationAstExpression(asMutationAstNode(elements[0].argument));
    if (
        call?.type !== 'CallExpression' &&
        call?.type !== 'OptionalCallExpression'
    ) {
        return undefined;
    }
    const callee = asMutationAstNode(call.callee);
    return readMutationAstName(callee?.property) === 'entries' ? call : undefined;
}

function readEntryProjection(callback: MutationAstNode | undefined): 0 | 1 | undefined {
    if (
        callback?.type !== 'ArrowFunctionExpression' &&
        callback?.type !== 'FunctionExpression'
    ) {
        return undefined;
    }
    const parameter = asMutationAstNodes(callback.params)[0];
    const body = readCallbackBody(asMutationAstNode(callback.body));
    if (!parameter || !body) {
        return undefined;
    }
    if (parameter.type === 'ArrayPattern' && body.type === 'Identifier') {
        const elements = Array.isArray(parameter.elements) ? parameter.elements : [];
        if (readMutationAstName(elements[0]) === readMutationAstName(body)) {
            return 0;
        }
        if (readMutationAstName(elements[1]) === readMutationAstName(body)) {
            return 1;
        }
    }
    if (
        parameter.type === 'Identifier' &&
        body.type === 'MemberExpression' &&
        readMutationAstName(body.object) === readMutationAstName(parameter) &&
        body.computed === true
    ) {
        const index = readMutationAstNumber(body.property);
        return index === 0 || index === 1 ? index : undefined;
    }
    return undefined;
}

function readCallbackBody(value: MutationAstNode | undefined): MutationAstNode | undefined {
    const body = unwrapMutationAstExpression(value);
    if (body?.type !== 'BlockStatement') {
        return body;
    }
    const statements = asMutationAstNodes(body.body);
    return statements.length === 1 && statements[0]?.type === 'ReturnStatement'
        ? unwrapMutationAstExpression(asMutationAstNode(statements[0].argument))
        : undefined;
}

function resolveStaticString(
    value: MutationAstNode | undefined,
    lexical: MutationBoundaryLexicalValues,
    _resolving: Set<string>
): string {
    return readExactStaticString(value, lexical);
}
