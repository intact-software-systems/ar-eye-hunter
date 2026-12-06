import { isCall, walkExecution, walkReachableAst } from '../../execution/mutation-boundary-execution-walk.ts';
import { asMutationAstNode, asMutationAstNodes, readMutationAstPosition, unwrapMutationAstExpression, type MutationAstNode } from '../../mutation-ast.ts';
import { readCallFamily, resolveArgumentSlot, resolveInvocationArguments, unwrapCallableParameter } from '../callables/mutation-boundary-call-arguments.ts';
import type { InvocationArgumentSlot } from '../callables/mutation-boundary-call-arguments.ts';
import { bindCallableResolution, callableArrayResolution, collectCallableTargets } from '../callables/mutation-boundary-callable-collections.ts';
import { discoverLocalCallables, indexCallableReferences } from '../callables/mutation-boundary-callable-definitions.ts';
import { appendInvocationAlias, canonicalStorageKey, unionStoredAliases, type CallableHeapAliasWrite } from '../callables/mutation-boundary-callable-heap.ts';
import {
    mergeCallableResolutions,
    resolveCallable,
    unknownLocalCallableResolution,
    type CallableAliasWrite,
    type CallableResolution,
    type CallableResolutionContext,
    type LocalCallableDefinition
} from '../callables/mutation-boundary-callable-resolution.ts';
import { isCapturedCallableWrite, projectCallableResolution, readCallablePatternWrites } from '../callables/mutation-boundary-callable-storage.ts';
import { readInvocationCallablePosition } from '../lexical/mutation-boundary-invocation-position.ts';
import { isCapturedFlowWrite, readFlowPatternWrites, type CapabilityFlowAccess, type ClosureExecutionWrite } from './mutation-boundary-capability-closures.ts';

interface InvocationContext extends CallableResolutionContext {
    readonly activeFunctionKey?: string;
    readonly aliases: Map<string, CallableAliasWrite[]>;
    readonly heapRoots: Map<string, CallableHeapAliasWrite[]>;
    readonly isConditional: (node: MutationAstNode) => boolean;
    readonly invocationPosition?: number;
}

type SummaryWrite = Omit<ClosureExecutionWrite, 'position'>;
interface CallableStoreEffect {
    readonly branches?: CallableAliasWrite['branches'];
    readonly conditional: boolean;
    readonly resolution: CallableResolution;
    readonly targetKey: string;
}
type InvocationEffect =
    | Readonly<{ kind: 'flow'; write: SummaryWrite; }>
    | Readonly<{ kind: 'store'; write: CallableStoreEffect; }>;

export function collectClosureExecutionWrites(
    program: MutationAstNode,
    access: CapabilityFlowAccess,
    isConditional: (node: MutationAstNode) => boolean
): readonly ClosureExecutionWrite[] {
    const programKey = access.functionKey(program);
    const definitions = discoverLocalCallables(program, programKey, access);
    const aliases = new Map<string, CallableAliasWrite[]>();
    const heapRoots = new Map<string, CallableHeapAliasWrite[]>();
    const context: InvocationContext = {
        access,
        aliases,
        heapRoots,
        byFunctionKey: new Map(definitions.map((definition) => [definition.functionKey, definition])),
        byReference: indexCallableReferences(definitions),
        isConditional,
        resolveCall: resolveReturnedCallable,
        storageKey: (key, position) => canonicalStorageKey(key, heapRoots, position)
    };
    collectCallableAliases(program, context);
    const roots: MutationAstNode[] = [
        program,
        ...definitions
            .filter(
                (definition) =>
                    definition.parentFunctionKey === programKey &&
                    ['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression'].includes(
                        definition.node.type
                    )
            )
            .map((definition) => definition.node)
    ];
    const writes: ClosureExecutionWrite[] = [];
    for (const root of roots) {
        walkExecution(root, (node) => {
            if (!isCall(node)) {
                return;
            }
            for (const effect of summarizeInvocations(node, context, new Set())) {
                if (effect.kind === 'store') {
                    appendInvocationAlias(context, effect.write.targetKey, {
                        ...effect.write,
                        position: readMutationAstPosition(node),
                        source: undefined
                    });
                }
                else {
                    writes.push({ ...effect.write, position: readMutationAstPosition(node) });
                }
            }
        }, { lexical: access.lexical });
    }
    return writes;
}

function collectCallableAliases(program: MutationAstNode, context: InvocationContext): void {
    walkReachableAst(program, (node, execution) => {
        const target = node.type === 'VariableDeclarator'
            ? asMutationAstNode(node.id)
            : node.type === 'AssignmentExpression'
            ? asMutationAstNode(node.left)
            : undefined;
        const source = node.type === 'VariableDeclarator'
            ? asMutationAstNode(node.init)
            : node.type === 'AssignmentExpression'
            ? asMutationAstNode(node.right)
            : undefined;
        const sourceResolution = resolveCallable(
            source,
            readMutationAstPosition(node),
            context,
            new Set()
        );
        if (sourceResolution.members.size > 0) {
            unionStoredAliases(target, source, context, {
                branches: execution.branches,
                conditional: execution.conditional,
                position: readMutationAstPosition(node)
            });
        }
        for (const write of readCallablePatternWrites(target, source, context.access)) {
            if (isCapturedCallableWrite(write.owner, node, context.access)) {
                continue;
            }
            appendInvocationAlias(context, write.targetKey, {
                branches: execution.branches,
                conditional: execution.conditional,
                position: readMutationAstPosition(node),
                projection: write.projection,
                source: write.source
            });
        }
    }, { lexical: context.access.lexical });
}

function summarizeInvocations(
    call: MutationAstNode,
    context: InvocationContext,
    activeFunctions: ReadonlySet<string>
): readonly InvocationEffect[] {
    if (readCallFamily(call, context.access) === 'bind') {
        return [];
    }
    const callPosition = readInvocationCallablePosition(
        asMutationAstNode(call.callee),
        readMutationAstPosition(call),
        {
            activeFunctionKey: context.activeFunctionKey,
            invocationPosition: context.invocationPosition,
            lexical: context.access.lexical
        }
    );
    const resolution = resolveCallable(asMutationAstNode(call.callee), callPosition, context, new Set());
    const effects: InvocationEffect[] = [];
    for (const target of resolution.targets.values()) {
        if (activeFunctions.has(target.definition.functionKey)) {
            continue;
        }
        effects.push(
            ...summarizeFunction(
                target.definition,
                bindCallArguments(
                    target.definition,
                    call,
                    context,
                    target.boundArguments,
                    target.boundUnknown
                ),
                activeFunctions,
                context.isConditional(call) || target.conditional || resolution.unresolved,
                readMutationAstPosition(call)
            )
        );
    }
    if (resolution.targets.size > 0 || resolution.localProvenance) {
        return effects;
    }
    for (const argument of asMutationAstNodes(call.arguments)) {
        const passed = resolveCallable(argument, readMutationAstPosition(call), context, new Set());
        if (!passed.localProvenance) {
            continue;
        }
        for (const target of collectCallableTargets(passed).values()) {
            if (activeFunctions.has(target.definition.functionKey)) {
                continue;
            }
            effects.push(
                ...summarizeFunction(
                    target.definition,
                    context,
                    activeFunctions,
                    true,
                    readMutationAstPosition(call)
                )
            );
        }
    }
    return effects;
}

function bindCallArguments(
    definition: LocalCallableDefinition,
    call: MutationAstNode,
    context: InvocationContext,
    boundArguments: readonly InvocationArgumentSlot[] = [],
    boundUnknown = false,
    resolving = new Set<string>()
): InvocationContext {
    const bindings = new Map(context.bindings);
    const invoked = resolveInvocationArguments(call, context, resolving);
    const arguments_ = [...boundArguments, ...invoked.slots];
    for (const [index, rawParameter] of asMutationAstNodes(definition.node.params).entries()) {
        const parameter = unwrapCallableParameter(rawParameter);
        const key = context.access.expressionKey(parameter);
        if (!key) {
            continue;
        }
        if (rawParameter.type === 'RestElement') {
            bindings.set(
                key,
                callableArrayResolution(
                    arguments_.slice(index).map((slot) => resolveArgumentSlot(slot, rawParameter, call, context, resolving)),
                    boundUnknown || invoked.unresolved
                )
            );
            continue;
        }
        bindings.set(
            key,
            resolveArgumentSlot(arguments_[index], rawParameter, call, context, resolving)
        );
    }
    return { ...context, bindings };
}

function resolveReturnedCallable(
    call: MutationAstNode,
    position: number,
    baseContext: CallableResolutionContext,
    resolving: Set<string>
): CallableResolution {
    const context = baseContext as InvocationContext;
    const rawCallee = unwrapMutationAstExpression(asMutationAstNode(call.callee));
    if (
        (rawCallee?.type === 'MemberExpression' || rawCallee?.type === 'OptionalMemberExpression') &&
        context.access.propertyName(rawCallee.property, rawCallee.computed === true) === 'bind'
    ) {
        const target = resolveCallable(asMutationAstNode(rawCallee.object), position, context, resolving);
        const arguments_ = resolveInvocationArguments(call, context, resolving);
        return bindCallableResolution(target, arguments_.slots, arguments_.unresolved);
    }
    const callees = resolveCallable(asMutationAstNode(call.callee), position, context, new Set(resolving));
    const returns: CallableResolution[] = [];
    for (const target of callees.targets.values()) {
        const returnKey = `return:${target.definition.functionKey}`;
        if (resolving.has(returnKey)) {
            returns.push(unknownLocalCallableResolution());
            continue;
        }
        const nextResolving = new Set(resolving).add(returnKey);
        const targetContext = bindCallArguments(
            target.definition,
            call,
            context,
            target.boundArguments,
            target.boundUnknown,
            nextResolving
        );
        const body = unwrapMutationAstExpression(asMutationAstNode(target.definition.node.body));
        if (body?.type !== 'BlockStatement') {
            const position = readMutationAstPosition(body ?? target.definition.node);
            returns.push(resolveCallable(body, position, targetContext, nextResolving));
            continue;
        }
        walkExecution(target.definition.node, (node) => {
            if (node.type !== 'ReturnStatement') {
                return;
            }
            returns.push(
                resolveCallable(asMutationAstNode(node.argument), readMutationAstPosition(node), targetContext, nextResolving)
            );
        }, { lexical: context.access.lexical });
    }
    if (returns.length === 0) {
        return callees.localProvenance ? unknownLocalCallableResolution() : callees;
    }
    return mergeCallableResolutions(
        returns,
        callees.unresolved || [...callees.targets.values()].some((target) => target.conditional)
    );
}

function summarizeFunction(
    definition: LocalCallableDefinition,
    context: InvocationContext,
    activeFunctions: ReadonlySet<string>,
    invocationConditional: boolean,
    invocationPosition: number
): readonly InvocationEffect[] {
    const nextActive = new Set(activeFunctions).add(definition.functionKey);
    const localAliases = new Map<string, CallableAliasWrite[]>(
        [...context.aliases].map(([key, writes]) => [key, [...writes]])
    );
    const localContext: InvocationContext = {
        ...context,
        activeFunctionKey: definition.functionKey,
        aliases: localAliases,
        invocationPosition
    };
    const effects: InvocationEffect[] = [];
    walkExecution(definition.node, (node, execution) => {
        const pattern = node.type === 'VariableDeclarator'
            ? asMutationAstNode(node.id)
            : node.type === 'AssignmentExpression'
            ? asMutationAstNode(node.left)
            : undefined;
        const value = node.type === 'VariableDeclarator'
            ? asMutationAstNode(node.init)
            : node.type === 'AssignmentExpression'
            ? asMutationAstNode(node.right)
            : undefined;
        for (const write of readFlowPatternWrites(pattern, value, context.access)) {
            if (!isCapturedFlowWrite(write, node, context.access)) {
                continue;
            }
            effects.push({
                kind: 'flow',
                write: {
                    ...write,
                    conditional: invocationConditional || context.isConditional(node)
                }
            });
        }
        for (const write of readCallablePatternWrites(pattern, value, context.access)) {
            if (!isCapturedCallableWrite(write.owner, node, context.access)) {
                continue;
            }
            let resolution = resolveCallable(write.source, readMutationAstPosition(node), localContext, new Set());
            resolution = projectCallableResolution(resolution, write.projection);
            if (!resolution.localProvenance) {
                continue;
            }
            const effect: CallableStoreEffect = {
                branches: execution.branches,
                conditional: invocationConditional || context.isConditional(node),
                resolution,
                targetKey: write.targetKey
            };
            effects.push({ kind: 'store', write: effect });
            appendInvocationAlias(localContext, write.targetKey, {
                ...effect,
                position: readMutationAstPosition(node),
                source: undefined
            });
        }
        if (!isCall(node)) {
            return;
        }
        for (const nested of summarizeInvocations(node, localContext, nextActive)) {
            if (nested.kind === 'store') {
                const write = {
                    ...nested.write,
                    conditional: invocationConditional || context.isConditional(node) ||
                        nested.write.conditional
                };
                effects.push({ kind: 'store', write });
                appendInvocationAlias(localContext, write.targetKey, {
                    ...write,
                    position: readMutationAstPosition(node),
                    source: undefined
                });
            }
            else {
                effects.push({
                    kind: 'flow',
                    write: {
                        ...nested.write,
                        conditional: invocationConditional || context.isConditional(node) ||
                            nested.write.conditional
                    }
                });
            }
        }
    }, { lexical: context.access.lexical });
    return effects;
}
