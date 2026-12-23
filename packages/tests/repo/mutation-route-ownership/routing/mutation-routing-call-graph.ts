import {
    asTypedMutationAstNode,
    asTypedMutationAstNodes,
    isMutationAstFunction,
    MUTATION_AST_METADATA_KEYS,
    readMutationAstMemberName,
    readMutationAstName,
    readMutationAstString,
    walkMutationAst,
    type MutationAstNode,
    type MutationAstValue
} from '../mutation-ast.ts';

interface ExecutedNodeScan {
    readonly matched: boolean;
    readonly callNames: ReadonlySet<string>;
    readonly callbacks: readonly MutationAstNode[];
}

export function findRouteRegistration(
    program: MutationAstNode,
    method: string,
    routePath: string
): MutationAstNode | undefined {
    return findAstNode(program, (node) => {
        if (node.type !== 'CallExpression') {
            return false;
        }
        const callee = asTypedMutationAstNode(node.callee);
        const arguments_ = asTypedMutationAstNodes(node.arguments);
        return (
            readMutationAstMemberName(callee) === method && resolveModuleString(program, arguments_[0]) === routePath
        );
    });
}

export function resolveModuleString(
    program: MutationAstNode,
    value: MutationAstNode | undefined,
    resolving = new Set<string>()
): string | undefined {
    if (!value) {
        return undefined;
    }
    const direct = readMutationAstString(value);
    if (direct !== undefined) {
        return direct;
    }
    if (value.type === 'Identifier') {
        const name = readMutationAstName(value);
        if (!name || resolving.has(name)) {
            return undefined;
        }
        const binding = findModuleConst(program, name);
        return binding
            ? resolveModuleString(program, asTypedMutationAstNode(binding.init), new Set(resolving).add(name))
            : undefined;
    }
    if (value.type === 'TemplateLiteral') {
        return resolveTemplate(program, value, resolving);
    }
    if (value.type !== 'BinaryExpression' || value.operator !== '+') {
        return undefined;
    }
    const left = resolveModuleString(program, asTypedMutationAstNode(value.left), resolving);
    const right = resolveModuleString(program, asTypedMutationAstNode(value.right), resolving);
    return left === undefined || right === undefined ? undefined : `${left}${right}`;
}

export function hasReachableAstNode(
    program: MutationAstNode,
    handler: MutationAstNode,
    predicate: (node: MutationAstNode) => boolean
): boolean {
    const functions = getLocalFunctions(program);
    const pending = [handler];
    const visited = new Set<MutationAstNode>();
    for (let current = pending.shift(); current !== undefined; current = pending.shift()) {
        if (visited.has(current)) {
            continue;
        }
        visited.add(current);
        const scan = scanExecutedNodes(current, predicate);
        if (scan.matched) {
            return true;
        }
        pending.push(...scan.callbacks.filter((callback) => !visited.has(callback)));
        for (const callName of scan.callNames) {
            const target = functions.get(callName);
            if (target && !visited.has(target)) {
                pending.push(target);
            }
        }
    }
    return false;
}

function scanExecutedNodes(
    root: MutationAstNode,
    predicate: (node: MutationAstNode) => boolean
): ExecutedNodeScan {
    const callNames = new Set<string>();
    const callbacks: MutationAstNode[] = [];
    const pending = [root];
    for (let node = pending.shift(); node !== undefined; node = pending.shift()) {
        if (node !== root && isMutationAstFunction(node)) {
            continue;
        }
        if (typeof node.type === 'string' && predicate(node)) {
            return { matched: true, callNames, callbacks };
        }
        if (node.type === 'CallExpression' || node.type === 'OptionalCallExpression') {
            const callee = asTypedMutationAstNode(node.callee);
            const name = readCallName(callee);
            if (name) {
                callNames.add(name);
            }
            if (callee && isMutationAstFunction(callee)) {
                callbacks.push(callee);
            }
            callbacks.push(...asTypedMutationAstNodes(node.arguments).filter(isMutationAstFunction));
        }
        else if (node.type === 'ReturnStatement') {
            const returned = asTypedMutationAstNode(node.argument);
            if (returned && isMutationAstFunction(returned)) {
                callbacks.push(returned);
            }
        }
        pending.push(...readAstChildren(node));
    }
    return { matched: false, callNames, callbacks };
}

export function findAstNode(
    value: MutationAstValue,
    predicate: (node: MutationAstNode) => boolean
): MutationAstNode | undefined {
    if (Array.isArray(value)) {
        for (const item of value) {
            const found = findAstNode(item, predicate);
            if (found) {
                return found;
            }
        }
        return undefined;
    }
    const node = asTypedMutationAstNode(value);
    if (node === undefined) {
        return undefined;
    }
    if (predicate(node)) {
        return node;
    }
    for (const child of readAstChildren(node)) {
        const found = findAstNode(child, predicate);
        if (found) {
            return found;
        }
    }
    return undefined;
}

/** A parsed program never changes, so its functions are collected once for all the routes that read it. */
const LOCAL_FUNCTIONS_BY_PROGRAM = new WeakMap<MutationAstNode, ReadonlyMap<string, MutationAstNode>>();

function getLocalFunctions(program: MutationAstNode): ReadonlyMap<string, MutationAstNode> {
    const known = LOCAL_FUNCTIONS_BY_PROGRAM.get(program) ?? collectLocalFunctions(program);
    LOCAL_FUNCTIONS_BY_PROGRAM.set(program, known);
    return known;
}

function collectLocalFunctions(
    program: MutationAstNode
): ReadonlyMap<string, MutationAstNode> {
    const functions = new Map<string, MutationAstNode>();
    walkMutationAst(program, (node) => {
        if (node.type === 'FunctionDeclaration') {
            const name = readMutationAstName(asTypedMutationAstNode(node.id));
            if (name) {
                functions.set(name, node);
            }
        }
        else if (node.type === 'VariableDeclarator') {
            const name = readMutationAstName(asTypedMutationAstNode(node.id));
            const init = asTypedMutationAstNode(node.init);
            if (
                name &&
                init &&
                (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')
            ) {
                functions.set(name, init);
            }
        }
        else if (
            node.type === 'ClassMethod' ||
            node.type === 'ClassPrivateMethod' ||
            node.type === 'ObjectMethod'
        ) {
            const name = readMutationAstName(asTypedMutationAstNode(node.key));
            if (name) {
                functions.set(name, node);
            }
        }
        else if (node.type === 'ObjectProperty') {
            const name = readMutationAstName(asTypedMutationAstNode(node.key));
            const value = asTypedMutationAstNode(node.value);
            if (
                name &&
                value &&
                (value.type === 'ArrowFunctionExpression' || value.type === 'FunctionExpression')
            ) {
                functions.set(name, value);
            }
        }
    });
    return functions;
}

function resolveTemplate(
    program: MutationAstNode,
    template: MutationAstNode,
    resolving: ReadonlySet<string>
): string | undefined {
    const expressions = asTypedMutationAstNodes(template.expressions);
    const quasis = asTypedMutationAstNodes(template.quasis);
    if (quasis.length !== expressions.length + 1) {
        return undefined;
    }
    let resolved = readTemplateElement(quasis[0]);
    if (resolved === undefined) {
        return undefined;
    }
    for (const [index, expression] of expressions.entries()) {
        const expressionValue = resolveModuleString(program, expression, new Set(resolving));
        const following = readTemplateElement(quasis[index + 1]);
        if (expressionValue === undefined || following === undefined) {
            return undefined;
        }
        resolved += expressionValue + following;
    }
    return resolved;
}

function findModuleConst(
    program: MutationAstNode,
    name: string
): MutationAstNode | undefined {
    for (const statement of asTypedMutationAstNodes(program.body)) {
        if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const') {
            continue;
        }
        const binding = asTypedMutationAstNodes(statement.declarations).find(
            (declaration) => readMutationAstName(asTypedMutationAstNode(declaration.id)) === name
        );
        if (binding) {
            return binding;
        }
    }
    return undefined;
}

/** Parser metadata is never executable; normalize child records and arrays at this one boundary. */
function readAstChildren(node: MutationAstNode): readonly MutationAstNode[] {
    const children: MutationAstNode[] = [];
    for (const [name, value] of Object.entries(node)) {
        if (MUTATION_AST_METADATA_KEYS.has(name)) {
            continue;
        }
        const child = asTypedMutationAstNode(value);
        children.push(...(child === undefined ? asTypedMutationAstNodes(value) : [child]));
    }
    return children;
}

export function readCallName(node: MutationAstNode | undefined): string {
    return readMutationAstName(node) || readMutationAstMemberName(node);
}

export function readMemberPath(node: MutationAstNode | undefined): string {
    if (!node) {
        return '';
    }
    if (node.type === 'Identifier') {
        return readMutationAstName(node);
    }
    if (node.type !== 'MemberExpression' && node.type !== 'OptionalMemberExpression') {
        return '';
    }
    const object = readMemberPath(asTypedMutationAstNode(node.object));
    const property = readMutationAstName(asTypedMutationAstNode(node.property));
    return object && property ? `${object}.${property}` : '';
}

function readTemplateElement(node: MutationAstNode | undefined): string | undefined {
    if (node?.type !== 'TemplateElement') {
        return undefined;
    }
    const value = node.value;
    return value !== null && typeof value === 'object' && 'cooked' in value && typeof value.cooked === 'string'
        ? value.cooked
        : undefined;
}
