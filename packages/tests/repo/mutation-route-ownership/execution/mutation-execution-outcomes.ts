import {
    asMutationAstNode,
    asMutationAstNodes,
    isMutationAstFunction,
    MUTATION_AST_METADATA_KEYS,
    readMutationAstValues,
    type MutationAstNode,
    type MutationAstValue
} from '../mutation-ast.ts';
import { isExecutionLoop, readExactExecutionIterable, readExecutionName } from './mutation-execution-ast.ts';
import {
    bindExecutionLoopPath,
    classifyExecutionLoopTest,
    classifyLoopBodyOutcomes,
    coalesceExecutionPaths,
    completeExecutionPaths,
    consumeUnlabeledBreak,
    NORMAL_COMPLETION,
    restoreExecutionContext,
    visitExecutionPaths,
    withExecutionBranch,
    writeExecutionLexicalPaths,
    type MutationExecutionAdapter,
    type MutationExecutionPath
} from './mutation-execution-path-state.ts';
import { evaluateStaticTruth } from './mutation-static-semantics.ts';
import { resolveSwitchEntries } from './mutation-switch-semantics.ts';

export function walkMutationPaths<State>(
    root: MutationAstNode,
    states: readonly State[],
    adapter: MutationExecutionAdapter<State>
): readonly MutationExecutionPath<State>[] {
    const paths = states.map((state) => ({
        branches: [],
        completion: NORMAL_COMPLETION,
        conditional: false,
        state
    }));
    const rootFunction = isMutationAstFunction(root) ? root : undefined;
    return walkNode(rootFunction ? rootFunction.body : root, paths, adapter, rootFunction);
}

function walkNode<State>(
    value: MutationAstValue,
    paths: readonly MutationExecutionPath<State>[],
    adapter: MutationExecutionAdapter<State>,
    rootFunction: MutationAstNode | undefined,
    loopLabel?: string
): readonly MutationExecutionPath<State>[] {
    if (Array.isArray(value)) {
        return walkSequence(value, paths, adapter, rootFunction);
    }
    const node = asMutationAstNode(value);
    if (!node) {
        return paths;
    }
    if (isMutationAstFunction(node) && node !== rootFunction) {
        if (adapter.nestedFunctions === 'skip') {
            return paths;
        }
        const entered = visitExecutionPaths(node, paths, adapter);
        walkSequence(
            [...readMutationAstValues(node.params), node.body],
            entered.map((path) => ({ ...path, completion: NORMAL_COMPLETION })),
            adapter,
            node
        );
        return paths;
    }
    const carried = paths.filter((path) => path.completion.kind !== 'normal');
    const normal = paths.filter((path) => path.completion.kind === 'normal');
    if (normal.length === 0) {
        return carried;
    }
    if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
        let evaluated = walkNode(node.callee, normal, adapter, rootFunction);
        evaluated = walkSequence(readMutationAstValues(node.arguments), evaluated, adapter, rootFunction);
        return [...carried, ...visitExecutionPaths(node, evaluated, adapter)];
    }
    const entered = visitExecutionPaths(node, normal, adapter);
    if (node.type === 'BlockStatement' || node.type === 'Program') {
        return [...carried, ...walkSequence(asMutationAstNodes(node.body), entered, adapter, rootFunction)];
    }
    if (node.type === 'IfStatement' || node.type === 'ConditionalExpression') {
        return [...carried, ...walkConditional(node, entered, adapter, rootFunction)];
    }
    if (node.type === 'LogicalExpression') {
        return [...carried, ...walkLogical(node, entered, adapter, rootFunction)];
    }
    if (node.type === 'SwitchStatement') {
        return [...carried, ...walkSwitch(node, entered, adapter, rootFunction)];
    }
    const loopNode = asMutationAstNode(node);
    if (isExecutionLoop(loopNode)) {
        return [...carried, ...walkLoop(loopNode, entered, adapter, rootFunction, loopLabel)];
    }
    if (node.type === 'LabeledStatement') {
        return [...carried, ...walkLabeled(node, entered, adapter, rootFunction)];
    }
    if (node.type === 'TryStatement') {
        return [...carried, ...walkTry(node, entered, adapter, rootFunction)];
    }
    if (node.type === 'BreakStatement' || node.type === 'ContinueStatement') {
        const kind = node.type === 'BreakStatement' ? 'break' : 'continue';
        return [
            ...carried,
            ...completeExecutionPaths(entered, { kind, label: readExecutionName(node.label) })
        ];
    }
    if (node.type === 'ReturnStatement' || node.type === 'ThrowStatement') {
        const evaluated = walkNode(node.argument, entered, adapter, rootFunction);
        const kind = node.type === 'ReturnStatement' ? 'return' : 'throw';
        return [...carried, ...completeExecutionPaths(evaluated, { kind })];
    }
    let current = entered;
    for (const [key, child] of Object.entries(node)) {
        if (!MUTATION_AST_METADATA_KEYS.has(key)) {
            current = coalesceExecutionPaths(
                walkNode(child, current, adapter, rootFunction),
                adapter
            );
        }
    }
    return [...carried, ...writeExecutionLexicalPaths(node, current, adapter)];
}

function walkSequence<State>(
    values: readonly MutationAstValue[],
    paths: readonly MutationExecutionPath<State>[],
    adapter: MutationExecutionAdapter<State>,
    rootFunction: MutationAstNode | undefined
): readonly MutationExecutionPath<State>[] {
    let current = paths;
    for (const value of values) {
        current = coalesceExecutionPaths(
            walkNode(value, current, adapter, rootFunction),
            adapter
        );
    }
    return current;
}

function walkConditional<State>(
    node: MutationAstNode,
    paths: readonly MutationExecutionPath<State>[],
    adapter: MutationExecutionAdapter<State>,
    rootFunction: MutationAstNode | undefined
): readonly MutationExecutionPath<State>[] {
    const tested = walkNode(node.test, paths, adapter, rootFunction);
    return tested.flatMap((path) => {
        if (path.completion.kind !== 'normal') {
            return [path];
        }
        const truth = evaluateStaticTruth(node.test, adapter.lexical(path.state));
        if (truth !== undefined) {
            return restoreExecutionContext(
                walkNode(truth ? node.consequent : node.alternate, [path], adapter, rootFunction),
                path
            );
        }
        const hasAlternate = !!asMutationAstNode(node.alternate);
        const consequent = walkNode(
            node.consequent,
            [withExecutionBranch(path, node, 0, hasAlternate ? 2 : 1, !hasAlternate)],
            adapter,
            rootFunction
        );
        const alternate = hasAlternate
            ? walkNode(
                node.alternate,
                [withExecutionBranch(path, node, 1, 2, false)],
                adapter,
                rootFunction
            )
            : [path];
        return restoreExecutionContext([...consequent, ...alternate], path);
    });
}

function walkLogical<State>(
    node: MutationAstNode,
    paths: readonly MutationExecutionPath<State>[],
    adapter: MutationExecutionAdapter<State>,
    rootFunction: MutationAstNode | undefined
): readonly MutationExecutionPath<State>[] {
    const left = coalesceExecutionPaths(
        walkNode(node.left, paths, adapter, rootFunction),
        adapter
    );
    const outcomes = left.flatMap((path) => {
        if (path.completion.kind !== 'normal') {
            return [path];
        }
        const truth = evaluateStaticTruth(node.left, adapter.lexical(path.state));
        const reachesRight = node.operator === '&&'
            ? truth !== false
            : node.operator === '||'
            ? truth !== true
            : true;
        const skipsRight = node.operator === '&&'
            ? truth !== true
            : node.operator === '||'
            ? truth !== false
            : false;
        const right = reachesRight
            ? walkNode(
                node.right,
                truth === undefined ? [withExecutionBranch(path, node, 0, 1, true)] : [path],
                adapter,
                rootFunction
            )
            : [];
        return restoreExecutionContext([...(skipsRight ? [path] : []), ...right], path);
    });
    return coalesceExecutionPaths(outcomes, adapter);
}

function walkSwitch<State>(
    node: MutationAstNode,
    paths: readonly MutationExecutionPath<State>[],
    adapter: MutationExecutionAdapter<State>,
    rootFunction: MutationAstNode | undefined
): readonly MutationExecutionPath<State>[] {
    const discriminants = walkNode(node.discriminant, paths, adapter, rootFunction);
    return discriminants.flatMap((path) => {
        if (path.completion.kind !== 'normal') {
            return [path];
        }
        const cases = asMutationAstNodes(node.cases);
        const entries = resolveSwitchEntries(node.discriminant, cases, adapter.lexical(path.state));
        const alternative = entries.entryIndices.length > 1 || entries.noMatchPossible;
        const tested = alternative
            ? walkSequence(cases.map((switchCase) => switchCase.test), [path], adapter, rootFunction)
            : [path];
        return tested.flatMap((testedPath) => {
            if (testedPath.completion.kind !== 'normal') {
                return [testedPath];
            }
            const outcomes = entries.entryIndices.flatMap((entryIndex, alternativeIndex) => {
                const entryPath = alternative
                    ? withExecutionBranch(
                        testedPath,
                        node,
                        alternativeIndex,
                        entries.entryIndices.length,
                        entries.noMatchPossible
                    )
                    : testedPath;
                const statements = cases.slice(entryIndex).flatMap((switchCase) => asMutationAstNodes(switchCase.consequent));
                return walkSequence(statements, [entryPath], adapter, rootFunction);
            });
            const noMatch = entries.noMatchPossible ? [testedPath] : [];
            return restoreExecutionContext(
                [...outcomes, ...noMatch].map(consumeUnlabeledBreak),
                testedPath
            );
        });
    });
}

function walkLabeled<State>(
    node: MutationAstNode,
    paths: readonly MutationExecutionPath<State>[],
    adapter: MutationExecutionAdapter<State>,
    rootFunction: MutationAstNode | undefined
): readonly MutationExecutionPath<State>[] {
    const label = readExecutionName(node.label);
    const body = asMutationAstNode(node.body);
    const outcomes = walkNode(
        body,
        paths,
        adapter,
        rootFunction,
        isExecutionLoop(body) ? label : undefined
    );
    return outcomes.map((path) =>
        path.completion.kind === 'break' && path.completion.label === label
            ? { ...path, completion: NORMAL_COMPLETION }
            : path
    );
}

function walkTry<State>(
    node: MutationAstNode,
    paths: readonly MutationExecutionPath<State>[],
    adapter: MutationExecutionAdapter<State>,
    rootFunction: MutationAstNode | undefined
): readonly MutationExecutionPath<State>[] {
    const attempted = walkNode(node.block, paths, adapter, rootFunction);
    const handler = asMutationAstNode(node.handler);
    const caught = attempted.flatMap((path) =>
        path.completion.kind === 'throw' && handler
            ? walkNode(
                handler.body,
                [{ ...path, completion: NORMAL_COMPLETION }],
                adapter,
                rootFunction
            )
            : [path]
    );
    const finalizer = asMutationAstNode(node.finalizer);
    if (!finalizer) {
        return caught;
    }
    return caught.flatMap((path) => {
        if (path.completion.kind === 'diverge') {
            return [path];
        }
        const prior = path.completion;
        return walkNode(
            finalizer,
            [{ ...path, completion: NORMAL_COMPLETION }],
            adapter,
            rootFunction
        ).map(
            (finalized) => finalized.completion.kind === 'normal' ? { ...finalized, completion: prior } : finalized
        );
    });
}

function walkLoop<State>(
    node: MutationAstNode,
    paths: readonly MutationExecutionPath<State>[],
    adapter: MutationExecutionAdapter<State>,
    rootFunction: MutationAstNode | undefined,
    label: string | undefined
): readonly MutationExecutionPath<State>[] {
    if (node.type === 'ForOfStatement' || node.type === 'ForInStatement') {
        return walkCollectionLoop(node, paths, adapter, rootFunction, label);
    }
    let entered = paths;
    if (node.type === 'ForStatement') {
        entered = walkNode(node.init, entered, adapter, rootFunction);
    }
    if (node.type !== 'DoWhileStatement') {
        entered = walkNode(node.test, entered, adapter, rootFunction);
    }
    return entered.flatMap((path) => {
        if (path.completion.kind !== 'normal') {
            return [path];
        }
        const truth = node.type === 'DoWhileStatement'
            ? true
            : node.test
            ? evaluateStaticTruth(node.test, adapter.lexical(path.state))
            : true;
        if (truth === false) {
            return [path];
        }
        const bodyPath = truth === undefined ? withExecutionBranch(path, node, 0, 1, true) : path;
        const body = classifyLoopBodyOutcomes(
            walkNode(node.body, [bodyPath], adapter, rootFunction),
            label
        );
        let phase = body.continuing;
        if (node.type === 'ForStatement') {
            phase = walkNode(node.update, phase, adapter, rootFunction);
        }
        if (node.test) {
            phase = walkNode(node.test, phase, adapter, rootFunction);
        }
        phase = classifyExecutionLoopTest(phase, node.test, adapter);
        return restoreExecutionContext(
            [...(truth === undefined ? [path] : []), ...phase, ...body.exited, ...body.escaped],
            path
        );
    });
}

function walkCollectionLoop<State>(
    node: MutationAstNode,
    paths: readonly MutationExecutionPath<State>[],
    adapter: MutationExecutionAdapter<State>,
    rootFunction: MutationAstNode | undefined,
    label: string | undefined
): readonly MutationExecutionPath<State>[] {
    const evaluated = walkNode(node.right, paths, adapter, rootFunction);
    return evaluated.flatMap((path) => {
        if (path.completion.kind !== 'normal') {
            return [path];
        }
        const elements = node.type === 'ForOfStatement'
            ? readExactExecutionIterable(node.right, adapter.lexical(path.state), new Set())
            : undefined;
        if (!elements) {
            const bodyPath = withExecutionBranch(
                bindExecutionLoopPath(path, node.left, [], true, adapter),
                node,
                0,
                1,
                true
            );
            const body = classifyLoopBodyOutcomes(
                walkNode(node.body, [bodyPath], adapter, rootFunction),
                label
            );
            return restoreExecutionContext([path, ...body.exited, ...body.escaped], path);
        }
        let active: readonly MutationExecutionPath<State>[] = [path];
        const exited: MutationExecutionPath<State>[] = [];
        const escaped: MutationExecutionPath<State>[] = [];
        for (const element of elements) {
            const iteration = active.map((candidate) => bindExecutionLoopPath(candidate, node.left, element ? [element] : [], !element, adapter));
            const outcomes = classifyLoopBodyOutcomes(
                walkNode(node.body, iteration, adapter, rootFunction),
                label
            );
            active = outcomes.continuing;
            exited.push(...outcomes.exited);
            escaped.push(...outcomes.escaped);
        }
        return restoreExecutionContext([...active, ...exited, ...escaped], path);
    });
}
