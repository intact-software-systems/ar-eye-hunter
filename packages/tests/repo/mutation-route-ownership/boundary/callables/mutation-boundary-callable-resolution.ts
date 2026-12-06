import type { ExecutionBranch } from '../../execution/mutation-boundary-execution-walk.ts';
import { executionWriteScenarios } from '../../execution/mutation-execution-branches.ts';
import {
    asMutationAstNode,
    asMutationAstNodes,
    type MutationAstNode
} from '../../mutation-ast.ts';
import { unwrapCapabilityExpression } from '../capabilities/mutation-boundary-capability-ast.ts';
import type { CapabilityFlowAccess } from '../capabilities/mutation-boundary-capability-closures.ts';
import type { InvocationArgumentSlot } from './mutation-boundary-call-arguments.ts';
import { projectCallableResolution } from './mutation-boundary-callable-storage.ts';

export interface LocalCallableDefinition {
    readonly functionKey: string;
    readonly node: MutationAstNode;
    readonly parentFunctionKey: string;
    readonly references: Map<string, number>;
}

export interface CallableAliasWrite {
    readonly branches?: readonly ExecutionBranch[];
    readonly conditional: boolean;
    readonly position: number;
    readonly projection?: readonly string[];
    readonly resolution?: CallableResolution;
    readonly source: MutationAstNode | undefined;
}

interface CallableTarget {
    readonly boundArguments: readonly InvocationArgumentSlot[];
    readonly boundUnknown: boolean;
    readonly conditional: boolean;
    readonly definition: LocalCallableDefinition;
}

export interface CallableResolution {
    readonly localProvenance: boolean;
    readonly members: ReadonlyMap<string, CallableResolution>;
    readonly targets: ReadonlyMap<string, CallableTarget>;
    readonly unresolved: boolean;
}

export interface CallableResolutionContext {
    readonly access: CapabilityFlowAccess;
    readonly aliases: ReadonlyMap<string, readonly CallableAliasWrite[]>;
    readonly bindings?: ReadonlyMap<string, CallableResolution>;
    readonly byFunctionKey: ReadonlyMap<string, LocalCallableDefinition>;
    readonly byReference: ReadonlyMap<string, readonly LocalCallableDefinition[]>;
    readonly storageKey?: (key: string, position: number) => string;
    readonly resolveCall?: (
        call: MutationAstNode,
        position: number,
        context: CallableResolutionContext,
        resolving: Set<string>
    ) => CallableResolution;
}

export function resolveCallable(
    value: MutationAstNode | undefined,
    position: number,
    context: CallableResolutionContext,
    resolving: Set<string>
): CallableResolution {
    const node = unwrapCapabilityExpression(value);
    if (!node) {
        return emptyResolution(false);
    }
    if (isFunction(node)) {
        return resolveFunction(node, context);
    }
    if (node.type === 'ObjectExpression') {
        return resolveObject(node, position, context, resolving);
    }
    if (node.type === 'ArrayExpression' || node.type === 'TupleExpression') {
        return resolveArray(node, position, context, resolving);
    }
    if (node.type === 'ConditionalExpression' || node.type === 'LogicalExpression') {
        return mergeResolutions(
            [
                resolveCallable(
                    asMutationAstNode(node.type === 'ConditionalExpression' ? node.consequent : node.left),
                    position,
                    context,
                    new Set(resolving)
                ),
                resolveCallable(
                    asMutationAstNode(node.type === 'ConditionalExpression' ? node.alternate : node.right),
                    position,
                    context,
                    new Set(resolving)
                )
            ],
            true
        );
    }
    if (node.type === 'SequenceExpression') {
        return resolveCallable(asMutationAstNodes(node.expressions).at(-1), position, context, resolving);
    }
    if (
        (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') &&
        context.resolveCall
    ) {
        return context.resolveCall(node, position, context, resolving);
    }
    if (node.type === 'MemberExpression' || node.type === 'OptionalMemberExpression') {
        return resolveMember(node, position, context, resolving);
    }
    const key = context.access.expressionKey(node);
    if (!key) {
        return emptyResolution(false);
    }
    return resolveKey(key, position, context, resolving);
}

function resolveFunction(node: MutationAstNode, context: CallableResolutionContext): CallableResolution {
    const definition = context.byFunctionKey.get(context.access.functionKey(node));
    return definition ? targetResolution(definition) : emptyResolution(true);
}

function resolveObject(
    object: MutationAstNode,
    position: number,
    context: CallableResolutionContext,
    resolving: Set<string>
): CallableResolution {
    const members = new Map<string, CallableResolution>();
    let unresolved = false;
    for (const property of asMutationAstNodes(object.properties)) {
        if (property.type === 'SpreadElement') {
            const spread = resolveCallable(asMutationAstNode(property.argument), position, context, resolving);
            for (const [name, value] of spread.members) {
                members.set(name, value);
            }
            unresolved = unresolved || spread.unresolved;
            continue;
        }
        const name = context.access.propertyName(property.key, property.computed === true);
        if (!name) {
            unresolved = true;
            continue;
        }
        const value = property.type === 'ObjectMethod' ? property : asMutationAstNode(property.value);
        members.set(name, resolveCallable(value, position, context, new Set(resolving)));
    }
    return {
        localProvenance: [...members.values()].some((member) => member.localProvenance),
        members,
        targets: new Map(),
        unresolved
    };
}

function resolveArray(
    array: MutationAstNode,
    position: number,
    context: CallableResolutionContext,
    resolving: Set<string>
): CallableResolution {
    const members = new Map<string, CallableResolution>();
    const elements = Array.isArray(array.elements) ? array.elements : [];
    for (const [index, rawValue] of elements.entries()) {
        const value = asMutationAstNode(rawValue);
        if (!value) {
            continue;
        }
        members.set(String(index), resolveCallable(value, position, context, new Set(resolving)));
    }
    return {
        localProvenance: [...members.values()].some((member) => member.localProvenance),
        members,
        targets: new Map(),
        unresolved: false
    };
}

function resolveMember(
    node: MutationAstNode,
    position: number,
    context: CallableResolutionContext,
    resolving: Set<string>
): CallableResolution {
    const rawKey = context.access.expressionKey(node);
    const key = rawKey ? (context.storageKey?.(rawKey, position) ?? rawKey) : '';
    const direct = key
        ? resolveKey(key, position, context, new Set(resolving))
        : emptyResolution(false);
    const object = resolveCallable(asMutationAstNode(node.object), position, context, new Set(resolving));
    const name = context.access.propertyName(node.property, node.computed === true);
    const rawObjectKey = context.access.expressionKey(node.object);
    const wildcardKey = rawObjectKey
        ? (context.storageKey?.(`${rawObjectKey}.*`, position) ?? `${rawObjectKey}.*`)
        : '';
    const wildcard = wildcardKey
        ? resolveKey(wildcardKey, position, context, new Set(resolving))
        : emptyResolution(false);
    const lastWrite = [...(context.aliases.get(key) ?? [])]
        .filter((write) => write.position < position)
        .toSorted((left, right) => left.position - right.position)
        .at(-1);
    if (lastWrite && !lastWrite.conditional) {
        return direct;
    }
    if (name && ['call', 'apply', 'bind'].includes(name) && object.localProvenance) {
        return mergeResolutions([direct, object], false);
    }
    if (name && object.members.has(name)) {
        return mergeResolutions([direct, object.members.get(name)!, wildcard], false);
    }
    if (object.members.size > 0 && !name) {
        return mergeResolutions([direct, wildcard, ...object.members.values()], true);
    }
    if (wildcard.localProvenance) {
        return mergeResolutions([direct, wildcard], true);
    }
    if (direct.targets.size > 0) {
        return direct;
    }
    return object.localProvenance
        ? { ...emptyResolution(true), unresolved: true }
        : emptyResolution(false);
}

function resolveKey(
    key: string,
    position: number,
    context: CallableResolutionContext,
    resolving: Set<string>
): CallableResolution {
    key = context.storageKey?.(key, position) ?? key;
    const bound = context.bindings?.get(key);
    if (bound) {
        return bound;
    }
    const resolutionKey = `${key}:${position}`;
    if (resolving.has(resolutionKey)) {
        return emptyResolution(true);
    }
    resolving.add(resolutionKey);
    const initial = resolveReferences(key, position, context);
    const ancestor = key.endsWith('.*') ? undefined : [...context.aliases.keys()]
        .filter((candidate) => key.startsWith(`${candidate}.`))
        .toSorted((left, right) => right.length - left.length)[0];
    let resolution = initial;
    if (ancestor) {
        const ancestorResolution = resolveKey(
            ancestor,
            position,
            context,
            resolving
        );
        const projection = key.slice(ancestor.length + 1).split('.');
        resolution = mergeResolutions(
            [initial, projectCallableResolution(ancestorResolution, projection)],
            false
        );
    }
    const result = resolveAliasWrites(key, position, context, resolving, resolution);
    resolving.delete(resolutionKey);
    return result;
}

function resolveAliasWrites(
    key: string,
    position: number,
    context: CallableResolutionContext,
    resolving: Set<string>,
    initial: CallableResolution
): CallableResolution {
    const writes = [...(context.aliases.get(key) ?? [])].toSorted(
        (left, right) => left.position - right.position
    ).filter((write) => write.position < position);
    const scenarios = executionWriteScenarios(writes).map((scenario) => {
        let resolution = initial;
        for (const write of scenario) {
            let source = write.resolution ??
                resolveCallable(write.source, write.position, context, resolving);
            let sourceKey = context.access.expressionKey(write.source);
            for (const member of write.projection ?? []) {
                sourceKey = sourceKey ? `${sourceKey}.${member}` : '';
                const storedKey = sourceKey
                    ? (context.storageKey?.(sourceKey, write.position) ?? sourceKey)
                    : '';
                source = storedKey && context.aliases.has(storedKey)
                    ? resolveKey(storedKey, write.position, context, resolving)
                    : (source.members.get(member) ?? emptyResolution(source.localProvenance));
            }
            const conditionWithoutBranch = write.conditional && !write.branches?.length;
            resolution = conditionWithoutBranch ? mergeResolutions([resolution, source], true) : source;
        }
        return resolution;
    });
    return scenarios.length === 1 ? scenarios[0] : mergeResolutions(scenarios, true);
}

function resolveReferences(
    key: string,
    position: number,
    context: CallableResolutionContext
): CallableResolution {
    const targets = new Map<string, CallableTarget>();
    for (const definition of context.byReference.get(key) ?? []) {
        const availableAt = definition.references.get(key) ?? Number.MAX_SAFE_INTEGER;
        if (availableAt <= position) {
            targets.set(definition.functionKey, {
                boundArguments: [],
                boundUnknown: false,
                conditional: false,
                definition
            });
        }
    }
    return resolutionFromTargets(targets, false);
}

export function mergeCallableResolutions(
    resolutions: readonly CallableResolution[],
    conditional: boolean
): CallableResolution {
    return mergeResolutions(resolutions, conditional);
}

export function unknownLocalCallableResolution(): CallableResolution {
    return emptyResolution(true);
}

function mergeResolutions(
    resolutions: readonly CallableResolution[],
    conditional: boolean
): CallableResolution {
    const targets = new Map<string, CallableTarget>();
    const memberNames = new Set(resolutions.flatMap((value) => [...value.members.keys()]));
    const members = new Map<string, CallableResolution>();
    for (const name of memberNames) {
        const values = resolutions.flatMap((value) => value.members.get(name) ?? []);
        members.set(name, mergeResolutions(values, conditional || values.length < resolutions.length));
    }
    for (const resolution of resolutions) {
        for (const target of resolution.targets.values()) {
            const current = targets.get(target.definition.functionKey);
            targets.set(target.definition.functionKey, {
                definition: target.definition,
                boundArguments: target.boundArguments,
                boundUnknown: target.boundUnknown,
                conditional: conditional || target.conditional || current?.conditional === true
            });
        }
    }
    return {
        localProvenance: resolutions.some((resolution) => resolution.localProvenance),
        members,
        targets,
        unresolved: resolutions.some((resolution) => resolution.unresolved) ||
            (conditional &&
                resolutions.some((resolution) => resolution.localProvenance) &&
                resolutions.some((resolution) => !resolution.localProvenance))
    };
}

function targetResolution(definition: LocalCallableDefinition): CallableResolution {
    return resolutionFromTargets(
        new Map([
            [
                definition.functionKey,
                {
                    boundArguments: [],
                    boundUnknown: false,
                    conditional: false,
                    definition
                }
            ]
        ]),
        false
    );
}

function resolutionFromTargets(
    targets: ReadonlyMap<string, CallableTarget>,
    unresolved: boolean
): CallableResolution {
    return {
        localProvenance: targets.size > 0,
        members: new Map(),
        targets,
        unresolved
    };
}

function emptyResolution(localProvenance: boolean): CallableResolution {
    return {
        localProvenance,
        members: new Map(),
        targets: new Map(),
        unresolved: localProvenance
    };
}

function isFunction(node: MutationAstNode | undefined): boolean {
    return (
        !!node &&
        [
            'ArrowFunctionExpression',
            'FunctionDeclaration',
            'FunctionExpression',
            'ObjectMethod',
            'ClassMethod',
            'ClassPrivateMethod'
        ].includes(node.type)
    );
}
