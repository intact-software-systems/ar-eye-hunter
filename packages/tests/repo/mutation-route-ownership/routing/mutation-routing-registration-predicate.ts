import {
    asMutationAstNode,
    asMutationAstNodes,
    readMutationAstMemberName,
    readMutationAstName,
    unwrapMutationAstExpression,
    type MutationAstNode
} from '../mutation-ast.ts';
export type RegistrationTypeCollection =
    | Readonly<{ kind: 'known'; types: ReadonlySet<string>; }>
    | Readonly<{ kind: 'unknown'; types: ReadonlySet<string>; }>;

export type RegistrationCollectionEvaluator = (
    value: MutationAstNode | undefined
) => RegistrationTypeCollection;

export const UNKNOWN_REGISTRATION_TYPES: RegistrationTypeCollection = {
    kind: 'unknown',
    types: new Set()
};

export function knownRegistrationTypes(
    types: Iterable<string>
): RegistrationTypeCollection {
    return { kind: 'known', types: new Set(types) };
}

export function unknownRegistrationTypes(
    provenTypes: Iterable<string> = []
): RegistrationTypeCollection {
    return { kind: 'unknown', types: new Set(provenTypes) };
}

export function filterRegistrationTypes(
    collection: RegistrationTypeCollection,
    callback: MutationAstNode | undefined,
    evaluateCollection: RegistrationCollectionEvaluator
): RegistrationTypeCollection {
    const predicate = readCallback(callback);
    if (!predicate) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const filtered = new Set<string>();
    let unresolved = collection.kind === 'unknown';
    for (const type of collection.types) {
        const result = evaluateBoolean(
            predicate.body,
            predicate.parameter,
            type,
            evaluateCollection
        );
        if (result === undefined) {
            unresolved = true;
        }
        else if (result) {
            filtered.add(type);
        }
    }
    return unresolved ? unknownRegistrationTypes(filtered) : knownRegistrationTypes(filtered);
}

export function mapRegistrationTypes(
    collection: RegistrationTypeCollection,
    callback: MutationAstNode | undefined,
    evaluateCollection: RegistrationCollectionEvaluator
): RegistrationTypeCollection {
    const mapper = readCallback(callback);
    if (!mapper) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const mapped = new Set<string>();
    let unresolved = collection.kind === 'unknown';
    for (const type of collection.types) {
        const result = evaluateMappedValue(
            mapper.body,
            mapper.parameter,
            type,
            evaluateCollection
        );
        if (result.kind === 'unknown') {
            unresolved = true;
        }
        else {
            for (const mappedType of result.types) {
                mapped.add(mappedType);
            }
        }
    }
    return unresolved ? unknownRegistrationTypes(mapped) : knownRegistrationTypes(mapped);
}

interface RegistrationCallback {
    readonly parameter: string;
    readonly body: MutationAstNode;
}

function readCallback(value: MutationAstNode | undefined): RegistrationCallback | undefined {
    if (
        value?.type !== 'ArrowFunctionExpression' &&
        value?.type !== 'FunctionExpression'
    ) {
        return undefined;
    }
    const parameter = readMutationAstName(asMutationAstNodes(value.params)[0]);
    let body = unwrapMutationAstExpression(asMutationAstNode(value.body));
    if (body?.type === 'BlockStatement') {
        const statements = asMutationAstNodes(body.body);
        body = statements.length === 1 && statements[0]?.type === 'ReturnStatement'
            ? unwrapMutationAstExpression(asMutationAstNode(statements[0].argument))
            : undefined;
    }
    return body ? { parameter, body } : undefined;
}

function evaluateBoolean(
    value: MutationAstNode,
    parameter: string,
    candidate: string,
    evaluateCollection: RegistrationCollectionEvaluator
): boolean | undefined {
    const node = unwrapMutationAstExpression(value);
    if (!node) {
        return undefined;
    }
    if (node.type === 'BooleanLiteral') {
        return node.value === true;
    }
    if (node.type === 'UnaryExpression' && node.operator === '!') {
        const result = asMutationAstNode(node.argument) && evaluateBoolean(
            asMutationAstNode(node.argument)!,
            parameter,
            candidate,
            evaluateCollection
        );
        return result === undefined ? undefined : !result;
    }
    if (node.type === 'LogicalExpression') {
        const left = asMutationAstNode(node.left) && evaluateBoolean(
            asMutationAstNode(node.left)!,
            parameter,
            candidate,
            evaluateCollection
        );
        const right = asMutationAstNode(node.right) && evaluateBoolean(
            asMutationAstNode(node.right)!,
            parameter,
            candidate,
            evaluateCollection
        );
        if (node.operator === '&&') {
            if (left === false || right === false) {
                return false;
            }
            return left === true && right === true ? true : undefined;
        }
        if (node.operator === '||') {
            if (left === true || right === true) {
                return true;
            }
            return left === false && right === false ? false : undefined;
        }
        return undefined;
    }
    if (
        node.type === 'BinaryExpression' && ['===', '!==', '==', '!='].includes(String(node.operator))
    ) {
        const left = readTypeValue(asMutationAstNode(node.left), parameter, candidate);
        const right = readTypeValue(asMutationAstNode(node.right), parameter, candidate);
        if (left === undefined || right === undefined) {
            return undefined;
        }
        const equal = left === right;
        return node.operator === '===' || node.operator === '==' ? equal : !equal;
    }
    if (node.type !== 'CallExpression' && node.type !== 'OptionalCallExpression') {
        return undefined;
    }
    const callee = asMutationAstNode(node.callee);
    if (readMutationAstMemberName(callee) !== 'includes') {
        return undefined;
    }
    const sought = readTypeValue(asMutationAstNodes(node.arguments)[0], parameter, candidate);
    if (sought === undefined) {
        return undefined;
    }
    const collection = evaluateCollection(asMutationAstNode(callee?.object));
    if (collection.types.has(sought)) {
        return true;
    }
    return collection.kind === 'known' ? false : undefined;
}

function evaluateMappedValue(
    value: MutationAstNode,
    parameter: string,
    candidate: string,
    evaluateCollection: RegistrationCollectionEvaluator
): RegistrationTypeCollection {
    const node = unwrapMutationAstExpression(value);
    if (!node) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const direct = readTypeValue(node, parameter, candidate);
    if (direct !== undefined) {
        return knownRegistrationTypes([direct]);
    }
    if (node.type === 'ArrayExpression' || node.type === 'TupleExpression') {
        const mapped = new Set<string>();
        for (const element of asMutationAstNodes(node.elements)) {
            const result = evaluateMappedValue(element, parameter, candidate, evaluateCollection);
            if (result.kind === 'unknown') {
                return result;
            }
            for (const type of result.types) {
                mapped.add(type);
            }
        }
        return knownRegistrationTypes(mapped);
    }
    if (node.type !== 'ConditionalExpression') {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    const test = asMutationAstNode(node.test) && evaluateBoolean(
        asMutationAstNode(node.test)!,
        parameter,
        candidate,
        evaluateCollection
    );
    if (test === undefined) {
        return UNKNOWN_REGISTRATION_TYPES;
    }
    return evaluateMappedValue(
        asMutationAstNode(test ? node.consequent : node.alternate)!,
        parameter,
        candidate,
        evaluateCollection
    );
}

function readTypeValue(
    value: MutationAstNode | undefined,
    parameter: string,
    candidate: string
): string | undefined {
    const node = unwrapMutationAstExpression(value);
    if (node?.type === 'Identifier' && readMutationAstName(node) === parameter) {
        return candidate;
    }
    if (node?.type !== 'MemberExpression' && node?.type !== 'OptionalMemberExpression') {
        return undefined;
    }
    return readMutationAstName(node.object) === 'AppInboxType' ? readMutationAstName(node.property) : undefined;
}
