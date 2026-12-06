import {
    asMutationAstNode,
    asMutationAstNodes,
    MUTATION_AST_METADATA_KEYS,
    readMutationAstName,
    type MutationAstNode,
    type MutationAstValue
} from '../../mutation-ast.ts';

interface Scope {
    readonly id: number;
    readonly parent?: Scope;
    readonly kind: 'program' | 'function' | 'block' | 'catch' | 'class';
    readonly classId?: number;
    readonly bindings: Map<string, string>;
}

export interface MutationBoundaryLexicalBindings {
    identifierKey(value: MutationAstValue): string;
    identifierFunctionKey(value: MutationAstValue): string;
    functionKey(value: MutationAstValue): string;
    thisKey(value: MutationAstValue): string;
}

export function createMutationBoundaryLexicalBindings(
    program: MutationAstNode
): MutationBoundaryLexicalBindings {
    const nodeScopes = new WeakMap<object, Scope>();
    const declarations = new WeakMap<object, string>();
    const bindingScopes = new Map<string, Scope>();
    let nextScopeId = 1;
    let nextClassId = 1;

    const createScope = (
        kind: Scope['kind'],
        parent?: Scope,
        classId?: number,
        inheritClassId = true
    ): Scope => ({
        id: nextScopeId++,
        parent,
        kind,
        classId: classId ?? (inheritClassId ? parent?.classId : undefined),
        bindings: new Map()
    });

    const declareName = (scope: Scope, name: string, node?: MutationAstNode): string => {
        let key = scope.bindings.get(name);
        if (!key) {
            key = `binding:${scope.id}:${name}`;
            scope.bindings.set(name, key);
            bindingScopes.set(key, scope);
        }
        if (node) {
            declarations.set(node, key);
        }
        return key;
    };

    const declarePattern = (value: MutationAstValue, scope: Scope): void => {
        const node = asMutationAstNode(value);
        if (!node) {
            return;
        }
        nodeScopes.set(node, scope);
        if (node.type === 'Identifier') {
            declareName(scope, readMutationAstName(node), node);
            return;
        }
        if (node.type === 'TSParameterProperty') {
            declarePattern(node.parameter, scope);
            return;
        }
        if (node.type === 'AssignmentPattern') {
            declarePattern(node.left, scope);
            return;
        }
        if (node.type === 'RestElement') {
            declarePattern(node.argument, scope);
            return;
        }
        if (node.type === 'ObjectPattern') {
            for (const property of asMutationAstNodes(node.properties)) {
                if (property.type === 'RestElement') {
                    declarePattern(property.argument, scope);
                }
                else {
                    declarePattern(property.value, scope);
                }
            }
            return;
        }
        if (node.type === 'ArrayPattern') {
            for (const element of asMutationAstNodes(node.elements)) {
                declarePattern(element, scope);
            }
        }
    };

    const nearestVariableScope = (scope: Scope): Scope => {
        let current: Scope | undefined = scope;
        while (current && current.kind !== 'function' && current.kind !== 'program') {
            current = current.parent;
        }
        return current ?? scope;
    };

    const scanChildren = (node: MutationAstNode, scope: Scope, skip: ReadonlySet<string>): void => {
        for (const [key, child] of Object.entries(node)) {
            if (skip.has(key) || MUTATION_AST_METADATA_KEYS.has(key)) {
                continue;
            }
            scan(child, scope);
        }
    };

    const scanFunction = (node: MutationAstNode, parent: Scope): void => {
        if (node.type === 'FunctionDeclaration') {
            const id = asMutationAstNode(node.id);
            if (id) {
                declareName(parent, readMutationAstName(id), id);
            }
        }
        const inheritsClassThis = [
            'ArrowFunctionExpression',
            'ClassMethod',
            'ClassPrivateMethod'
        ].includes(node.type);
        const scope = createScope('function', parent, undefined, inheritsClassThis);
        nodeScopes.set(node, scope);
        const id = asMutationAstNode(node.id);
        if (id && node.type === 'FunctionExpression') {
            declareName(scope, readMutationAstName(id), id);
        }
        for (const parameter of asMutationAstNodes(node.params)) {
            declarePattern(parameter, scope);
        }
        scanChildren(node, scope, new Set(['id']));
    };

    const scanClass = (node: MutationAstNode, parent: Scope): void => {
        const id = asMutationAstNode(node.id);
        if (id && node.type === 'ClassDeclaration') {
            declareName(parent, readMutationAstName(id), id);
        }
        const scope = createScope('class', parent, nextClassId++);
        nodeScopes.set(node, scope);
        if (id && node.type === 'ClassExpression') {
            declareName(scope, readMutationAstName(id), id);
        }
        scanChildren(node, scope, new Set(['id']));
    };

    const scan = (value: MutationAstValue, scope: Scope): void => {
        if (!value || typeof value !== 'object') {
            return;
        }
        if (Array.isArray(value)) {
            for (const child of value) {
                scan(child, scope);
            }
            return;
        }
        const node = value as MutationAstNode;
        nodeScopes.set(node, scope);
        if (isFunction(node)) {
            scanFunction(node, scope);
            return;
        }
        if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
            scanClass(node, scope);
            return;
        }
        if (node.type === 'BlockStatement' || node.type === 'StaticBlock') {
            const block = createScope('block', scope);
            nodeScopes.set(node, block);
            scanChildren(node, block, new Set());
            return;
        }
        if (node.type === 'CatchClause') {
            const catchScope = createScope('catch', scope);
            nodeScopes.set(node, catchScope);
            declarePattern(node.param, catchScope);
            scanChildren(node, catchScope, new Set(['param']));
            return;
        }
        if (node.type === 'VariableDeclaration') {
            const target = node.kind === 'var' ? nearestVariableScope(scope) : scope;
            for (const declaration of asMutationAstNodes(node.declarations)) {
                declarePattern(declaration.id, target);
            }
        }
        else if (node.type === 'ImportDeclaration') {
            for (const specifier of asMutationAstNodes(node.specifiers)) {
                const local = asMutationAstNode(specifier.local);
                if (local) {
                    declareName(scope, readMutationAstName(local), local);
                }
            }
        }
        scanChildren(node, scope, new Set());
    };

    const root = createScope('program');
    scan(program, root);

    const resolve = (node: MutationAstNode): string => {
        const declared = declarations.get(node);
        if (declared) {
            return declared;
        }
        const name = readMutationAstName(node);
        let scope = nodeScopes.get(node);
        while (scope) {
            const key = scope.bindings.get(name);
            if (key) {
                return key;
            }
            scope = scope.parent;
        }
        return name ? `unbound:${name}` : '';
    };

    const functionKey = (scope: Scope | undefined): string => {
        let current = scope;
        while (current && current.kind !== 'function' && current.kind !== 'program') {
            current = current.parent;
        }
        return current ? `function:${current.id}` : '';
    };

    return {
        identifierKey: (value) => {
            const node = asMutationAstNode(value);
            return node?.type === 'Identifier' ? resolve(node) : '';
        },
        identifierFunctionKey: (value) => {
            const node = asMutationAstNode(value);
            if (node?.type !== 'Identifier') {
                return '';
            }
            return functionKey(bindingScopes.get(resolve(node)));
        },
        functionKey: (value) => {
            const node = asMutationAstNode(value);
            return functionKey(node && nodeScopes.get(node));
        },
        thisKey: (value) => {
            const node = asMutationAstNode(value);
            let scope = node && nodeScopes.get(node);
            while (scope) {
                if (scope.classId !== undefined) {
                    return `class:${scope.classId}:this`;
                }
                if (scope.kind === 'function') {
                    return '';
                }
                scope = scope.parent;
            }
            return '';
        }
    };
}

function isFunction(node: MutationAstNode): boolean {
    return [
        'FunctionDeclaration',
        'FunctionExpression',
        'ArrowFunctionExpression',
        'ObjectMethod',
        'ClassMethod',
        'ClassPrivateMethod'
    ].includes(node.type);
}
