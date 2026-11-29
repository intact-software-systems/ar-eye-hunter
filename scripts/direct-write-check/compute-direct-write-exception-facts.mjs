import path from 'node:path';
import { Node, SyntaxKind } from 'ts-morph';

import { findProjectNodes, sortFacts, toRepositoryPath, toResolvedSymbol, toSiteId } from './direct-write-sites.mjs';

/** The admission ports under `packages/shared/alm` an exception's write reads and writes its rows through. */
const PORT_NAMES = new Set([
    'ALAdmissionReadContext',
    'ALAdmissionWriteContext',
    'ALAdmissionWorkWriteContext',
    'ALAdmissionBackend',
    'ALAdmissionWorkBackend',
    'ALWorkQueuePort'
]);
const ALM_PACKAGE = 'packages/shared/alm/';

/**
 * For each owner `path#Class.method` an exception's writes name (`scope.exceptionWriteOwners`), what the source holds:
 * every call site that resolves to the method by symbol, the class's own methods it calls on `this`, and the number
 * of its calls, by method, of a method declared on an admission port. An owner the source no longer declares is
 * `declared: false`.
 */
export function computeDirectWriteExceptionFacts(project, scope) {
    return sortFacts(scope.exceptionWriteOwners.map((owner) => {
        const method = findOwnerMethod(project, scope.root, owner);
        if (method === undefined) {
            return { id: owner, declared: false };
        }
        return {
            id: owner,
            declared: true,
            callers: computeCallers(project, scope.root, method),
            selfCalls: computeSelfCalls(method),
            portCalls: computePortCalls(method, scope.root)
        };
    }));
}

function findOwnerMethod(project, root, owner) {
    const [modulePath, member] = owner.split('#');
    const [className, methodName] = member.split('.');
    const sourceFile = project.getSourceFile(path.join(root, modulePath));
    const method = sourceFile?.getClass(className)?.getMethod(methodName);
    return method?.isOverload() === true ? method.getImplementation() : method;
}

/**
 * Calls whose method resolves to one of the owner's declarations, overloads included. Declarations, not symbols, are
 * compared: a call of a method that answers a union resolves to a transient symbol of the same declaration.
 */
function computeCallers(project, root, method) {
    const declarations = new Set([method, ...method.getOverloads()].map((declaration) => declaration.compilerNode));
    const callers = findProjectNodes(project, SyntaxKind.CallExpression)
        .filter((call) => {
            const callee = call.getExpression();
            return Node.isPropertyAccessExpression(callee) &&
                callee.getName() === method.getName() &&
                (toResolvedSymbol(callee.getNameNode())?.getDeclarations() ?? []).some((declaration) =>
                    declarations.has(declaration.compilerNode)
                );
        })
        .map((call) => toSiteId(call, root));
    return [...new Set(callers)].toSorted();
}

function computeSelfCalls(method) {
    const ownClass = method.getParent();
    const names = method.getDescendantsOfKind(SyntaxKind.CallExpression)
        .map((call) => call.getExpression())
        .filter((callee) =>
            Node.isPropertyAccessExpression(callee) &&
            Node.isThisExpression(callee.getExpression()) &&
            (toResolvedSymbol(callee.getNameNode())?.getDeclarations() ?? []).some((declaration) =>
                Node.isMethodDeclaration(declaration) && declaration.getParent() === ownClass
            )
        )
        .map((callee) => callee.getName());
    return [...new Set(names)].toSorted();
}

function computePortCalls(method, root) {
    const counts = new Map();
    for (const call of method.getDescendantsOfKind(SyntaxKind.CallExpression)) {
        const callee = call.getExpression();
        if (Node.isPropertyAccessExpression(callee) && isPortDeclaredMethod(callee, root)) {
            counts.set(callee.getName(), (counts.get(callee.getName()) ?? 0) + 1);
        }
    }
    return Object.fromEntries([...counts].toSorted(([left], [right]) => left < right ? -1 : 1));
}

/** A call whose method is declared on a port, as the queue facts read a method's declaration. */
function isPortDeclaredMethod(callee, root) {
    return (toResolvedSymbol(callee.getNameNode())?.getDeclarations() ?? []).some((declaration) => {
        const owner = declaration.getParent();
        return Node.isInterfaceDeclaration(owner) &&
            PORT_NAMES.has(owner.getName()) &&
            toRepositoryPath(declaration.getSourceFile(), root).startsWith(ALM_PACKAGE);
    });
}
