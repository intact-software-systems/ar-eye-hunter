import { createMutationBoundaryLexicalValues, type MutationBoundaryLexicalValues } from '../boundary/lexical/mutation-boundary-lexical-values.ts';
import {
    asMutationAstNode,
    asMutationAstNodes,
    readMutationAstMemberName,
    readMutationAstName,
    unwrapMutationAstExpression,
    type MutationAstNode
} from '../mutation-ast.ts';
import { findAstNode } from './mutation-routing-call-graph.ts';
import { readInvocationLexicalPaths } from './mutation-routing-invocation-lexical.ts';
import {
    evaluateLexicalIdentifier,
    evaluateLexicalMember,
    isProvenGlobalBuiltin,
    isStaticObjectEntries,
    readAppInboxType,
    type MutationRoutingProgramLoader
} from './mutation-routing-lexical-evaluation.ts';
import { containsNode, isFunction, readBoundNames } from './mutation-routing-live-ast.ts';
import { evaluateMapEntriesProjection, evaluateMapProjection, readStaticCollectionMethod } from './mutation-routing-map-collection.ts';
import { evaluateObjectEntriesMap, evaluateStaticObjectCollection } from './mutation-routing-object-collection.ts';
import {
    filterRegistrationTypes,
    knownRegistrationTypes,
    mapRegistrationTypes,
    UNKNOWN_REGISTRATION_TYPES,
    unknownRegistrationTypes,
    type RegistrationTypeCollection
} from './mutation-routing-registration-predicate.ts';

export type { MutationRoutingProgramLoader } from './mutation-routing-lexical-evaluation.ts';

export function hasLiveAppInboxRegistration(
    program: MutationAstNode,
    filePath: string,
    call: MutationAstNode,
    typeArgument: MutationAstNode,
    expectedType: string,
    loadProgram: MutationRoutingProgramLoader
): boolean {
    if (typeArgument.type !== 'Identifier') {
        return false;
    }
    const lexical = createMutationBoundaryLexicalValues(program);
    const binding = readMutationAstName(typeArgument);
    const loop = findAstNode(
        program,
        (node) =>
            node.type === 'ForOfStatement' &&
            containsNode(node.body, call) &&
            readBoundNames(node.left).has(binding)
    );
    if (loop) {
        const invocationPaths = readInvocationLexicalPaths(program, loop, lexical);
        return hasKnownType(
            intersectTypes(
                invocationPaths.map((invocationLexicals) =>
                    mergeTypes(
                        invocationLexicals.map((invocationLexical) =>
                            evaluateTypes(
                                asMutationAstNode(loop.right),
                                program,
                                filePath,
                                loadProgram,
                                invocationLexical
                            )
                        )
                    )
                )
            ),
            expectedType
        );
    }
    const iteration = findAstNode(program, (node) => {
        if (
            node.type !== 'CallExpression' ||
            readMutationAstMemberName(asMutationAstNode(node.callee)) !== 'forEach'
        ) {
            return false;
        }
        return asMutationAstNodes(node.arguments).some(
            (argument) =>
                isFunction(argument) &&
                readBoundNames(asMutationAstNodes(argument.params)[0]).has(binding) &&
                containsNode(argument.body, call)
        );
    });
    const callee = asMutationAstNode(iteration?.callee);
    return (
        !!callee &&
        hasKnownType(
            evaluateTypes(
                asMutationAstNode(callee.object),
                program,
                filePath,
                loadProgram,
                lexical
            ),
            expectedType
        )
    );
}

function evaluateTypes(
    value: MutationAstNode | undefined,
    program: MutationAstNode,
    filePath: string,
    loadProgram: MutationRoutingProgramLoader,
    lexical: MutationBoundaryLexicalValues,
    resolving = new Set<string>()
): RegistrationTypeCollection {
    const node = unwrapMutationAstExpression(value);
    if (!node) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const lexicalContext = {
        program,
        filePath,
        loadProgram,
        lexical,
        evaluate: (
            candidate: MutationAstNode | undefined,
            nextProgram: MutationAstNode,
            nextPath: string,
            nextLexical: MutationBoundaryLexicalValues,
            nextResolving: Set<string>
        ) => evaluateTypes(
            candidate,
            nextProgram,
            nextPath,
            loadProgram,
            nextLexical,
            nextResolving
        )
    };
    const direct = readAppInboxType(node);
    if (direct) {
        return knownRegistrationTypes([direct]);
    }
    if (node.type === 'ArrayExpression' || node.type === 'TupleExpression') {
        return mergeTypes(
            asMutationAstNodes(node.elements).map((element) =>
                evaluateTypes(
                    element,
                    program,
                    filePath,
                    loadProgram,
                    lexical,
                    resolving
                )
            )
        );
    }
    if (node.type === 'ObjectExpression') {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    if (node.type === 'SpreadElement') {
        return evaluateTypes(
            asMutationAstNode(node.argument),
            program,
            filePath,
            loadProgram,
            lexical,
            resolving
        );
    }
    if (node.type === 'Identifier') {
        return evaluateLexicalIdentifier(node, lexicalContext, resolving);
    }
    if (
        node.type === 'MemberExpression' ||
        node.type === 'OptionalMemberExpression'
    ) {
        return evaluateLexicalMember(node, lexicalContext, resolving);
    }
    if (node.type === 'NewExpression') {
        if (isProvenGlobalBuiltin(asMutationAstNode(node.callee), 'Map', lexical)) {
            return UNKNOWN_REGISTRATION_TYPES;
        }
        if (!isProvenGlobalBuiltin(asMutationAstNode(node.callee), 'Set', lexical)) {
            return UNKNOWN_REGISTRATION_TYPES;
        }
        return mergeTypes(
            asMutationAstNodes(node.arguments).map((argument) =>
                evaluateTypes(
                    argument,
                    program,
                    filePath,
                    loadProgram,
                    lexical,
                    resolving
                )
            )
        );
    }
    if (node.type === 'ConditionalExpression') {
        const test = asMutationAstNode(node.test);
        if (test?.type === 'BooleanLiteral') {
            return evaluateTypes(
                asMutationAstNode(test.value === true ? node.consequent : node.alternate),
                program,
                filePath,
                loadProgram,
                lexical,
                resolving
            );
        }
        const consequent = evaluateTypes(
            asMutationAstNode(node.consequent),
            program,
            filePath,
            loadProgram,
            lexical,
            resolving
        );
        const alternate = evaluateTypes(
            asMutationAstNode(node.alternate),
            program,
            filePath,
            loadProgram,
            lexical,
            resolving
        );
        return equalKnownTypes(consequent, alternate) ? consequent : UNKNOWN_REGISTRATION_TYPES;
    }
    if (
        node.type !== 'CallExpression' &&
        node.type !== 'OptionalCallExpression'
    ) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const callee = asMutationAstNode(node.callee);
    const method = readStaticCollectionMethod(callee, lexical) || readMutationAstMemberName(callee);
    const collectionMethod = method &&
        ['filter', 'map', 'flatMap', 'values', 'keys', 'entries'].includes(method);
    const staticObjectCollection = ['values', 'keys', 'entries'].includes(method) &&
        isProvenGlobalBuiltin(asMutationAstNode(callee?.object), 'Object', lexical);
    if (!collectionMethod) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const source = collectionMethod && !staticObjectCollection
        ? asMutationAstNode(callee?.object)
        : asMutationAstNodes(node.arguments)[0];
    const evaluateCollection = (candidate: MutationAstNode | undefined) =>
        evaluateTypes(
            candidate,
            program,
            filePath,
            loadProgram,
            lexical,
            resolving
        );
    const mapProjection = evaluateMapProjection(
        method,
        source,
        lexical,
        evaluateCollection
    );
    if (mapProjection) {
        return mapProjection;
    }
    if (method === 'map' || method === 'flatMap') {
        const entriesProjection = evaluateMapEntriesProjection(
            source,
            asMutationAstNodes(node.arguments)[0],
            lexical,
            evaluateCollection
        );
        if (entriesProjection) {
            return entriesProjection;
        }
    }
    const types = evaluateTypes(
        source,
        program,
        filePath,
        loadProgram,
        lexical,
        resolving
    );
    if (
        (method === 'map' || method === 'flatMap') &&
        isStaticObjectEntries(source, lexical)
    ) {
        return evaluateObjectEntriesMap(
            asMutationAstNodes(source?.arguments)[0],
            asMutationAstNodes(node.arguments)[0],
            evaluateCollection
        );
    }
    if (staticObjectCollection) {
        return evaluateStaticObjectCollection(method, source, evaluateCollection);
    }
    if (method === 'filter') {
        return filterRegistrationTypes(
            types,
            asMutationAstNodes(node.arguments)[0],
            evaluateCollection
        );
    }
    if (method === 'map' || method === 'flatMap') {
        return mapRegistrationTypes(
            types,
            asMutationAstNodes(node.arguments)[0],
            evaluateCollection
        );
    }
    return types;
}

function mergeTypes(
    collections: readonly RegistrationTypeCollection[]
): RegistrationTypeCollection {
    const types = new Set<string>();
    let unresolved = false;
    for (const collection of collections) {
        if (collection.kind === 'unknown') {
            unresolved = true;
        }
        for (const type of collection.types) {
            types.add(type);
        }
    }
    return unresolved ? unknownRegistrationTypes(types) : knownRegistrationTypes(types);
}

function intersectTypes(
    collections: readonly RegistrationTypeCollection[]
): RegistrationTypeCollection {
    if (collections.length === 0) {
        return knownRegistrationTypes([]);
    }
    const types = new Set(collections[0]?.types ?? []);
    for (const collection of collections.slice(1)) {
        for (const type of types) {
            if (!collection.types.has(type)) {
                types.delete(type);
            }
        }
    }
    return knownRegistrationTypes(types);
}

function equalKnownTypes(
    left: RegistrationTypeCollection,
    right: RegistrationTypeCollection
): boolean {
    if (left.kind === 'unknown' || right.kind === 'unknown') {
        return false;
    }
    return (
        left.types.size === right.types.size &&
        [...left.types].every((type) => right.types.has(type))
    );
}

function hasKnownType(
    collection: RegistrationTypeCollection,
    expectedType: string
): boolean {
    return collection.types.has(expectedType);
}
