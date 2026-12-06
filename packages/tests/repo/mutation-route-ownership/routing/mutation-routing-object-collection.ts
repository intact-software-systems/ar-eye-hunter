import {
    asMutationAstNode,
    asMutationAstNodes,
    readMutationAstName,
    readMutationAstNumber,
    unwrapMutationAstExpression,
    type MutationAstNode
} from '../mutation-ast.ts';
import {
    knownRegistrationTypes,
    UNKNOWN_REGISTRATION_TYPES,
    unknownRegistrationTypes,
    type RegistrationTypeCollection
} from './mutation-routing-registration-predicate.ts';

type RegistrationCollectionEvaluator = (
    value: MutationAstNode | undefined
) => RegistrationTypeCollection;

export function evaluateStaticObjectCollection(
    method: string,
    source: MutationAstNode | undefined,
    evaluate: RegistrationCollectionEvaluator
): RegistrationTypeCollection {
    if (method === 'entries') {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    if (method !== 'keys' && method !== 'values') {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    return evaluateObjectProjection(source, method === 'keys' ? 0 : 1, evaluate);
}

export function evaluateObjectEntriesMap(
    source: MutationAstNode | undefined,
    callback: MutationAstNode | undefined,
    evaluate: RegistrationCollectionEvaluator
): RegistrationTypeCollection {
    const projection = readEntryProjection(callback);
    return projection === undefined
        ? UNKNOWN_REGISTRATION_TYPES
        : evaluateObjectProjection(source, projection, evaluate);
}

function evaluateObjectProjection(
    source: MutationAstNode | undefined,
    projection: 0 | 1,
    evaluate: RegistrationCollectionEvaluator
): RegistrationTypeCollection {
    const object = unwrapMutationAstExpression(source);
    if (object?.type !== 'ObjectExpression') {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const collections: RegistrationTypeCollection[] = [];
    for (const property of asMutationAstNodes(object.properties)) {
        if (property.type === 'SpreadElement' || property.type === 'ObjectMethod') {
            return UNKNOWN_REGISTRATION_TYPES;
        }
        const projected = projection === 0
            ? property.computed === true ? asMutationAstNode(property.key) : undefined
            : asMutationAstNode(property.value);
        collections.push(projected ? evaluate(projected) : UNKNOWN_REGISTRATION_TYPES);
    }
    return mergeTypes(collections);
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
        return undefined;
    }
    if (
        parameter.type !== 'Identifier' ||
        (body.type !== 'MemberExpression' && body.type !== 'OptionalMemberExpression') ||
        readMutationAstName(body.object) !== readMutationAstName(parameter) || body.computed !== true
    ) {
        return undefined;
    }
    const index = readMutationAstNumber(body.property);
    return index === 0 || index === 1 ? index : undefined;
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
