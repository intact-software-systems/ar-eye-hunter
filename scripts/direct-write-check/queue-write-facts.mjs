import { Node, SyntaxKind } from 'ts-morph';

import {
    findProjectNodes,
    sortFacts,
    toRepositoryPath,
    toResolvedSymbol,
    toSiteId,
    toTypeSymbols
} from './direct-write-sites.mjs';

/** The queue API's row writes, claims, renewals and releases: AppInbox, its workers and the ALM stores use them. */
const QUEUE_WRITE_METHODS = new Set([
    'deleteExpired',
    'enqueue',
    'enqueueIfAbsent',
    'releaseEntries',
    'removeItem',
    'renewReservations',
    'replaceIfObserved',
    'reserveEntries',
    'reserveOverdueRetryEntries',
    'reserveRetryExhaustionFinalizations',
    'reserveTimeoutEntries',
    'setItem',
    'writeIfAbsent'
]);
const QUEUE_PACKAGES = ['packages/shared/queuebox/', 'packages/shared-server/queuebox/'];
/**
 * The ALM work-queue port, the one way the transport admission path's stores and their workers write their own queue
 * outside the backend's `write`: its retain, claims, renewal and release are queue writes wherever they are called.
 */
const AL_WORK_QUEUE_PORT_PATH = 'packages/shared/alm/work/al-work-queue-port.ts';
const AL_WORK_QUEUE_PORT_WRITE_METHODS = new Set([
    'claim',
    'claimObserved',
    'finalizeExhausted',
    'releaseAll',
    'renewAll',
    'retainIfAbsent'
]);

/**
 * Owners that call a queue write method whose receiver type or method declaration the queue packages hold, or a write
 * method the ALM work-queue port declares, by method.
 */
export function computeQueueWriteFacts(project, scope) {
    const methodsById = new Map();
    for (const call of findProjectNodes(project, SyntaxKind.CallExpression)) {
        const callee = call.getExpression();
        if (Node.isPropertyAccessExpression(callee) && isQueueWriteCall(callee, scope)) {
            const id = toSiteId(call, scope.root);
            methodsById.set(id, [...(methodsById.get(id) ?? []), callee.getName()]);
        }
    }
    return sortFacts(
        [...methodsById].map(([id, methods]) => ({
            id,
            count: methods.length,
            methods: [...new Set(methods)].toSorted()
        }))
    );
}

function isQueueWriteCall(callee, scope) {
    const method = callee.getName();
    if (AL_WORK_QUEUE_PORT_WRITE_METHODS.has(method) && isWorkQueuePortMethod(callee, scope)) {
        return true;
    }
    return QUEUE_WRITE_METHODS.has(method) &&
        (isQueueTypedReceiver(callee.getExpression(), scope) || isQueueDeclaredMethod(callee, scope));
}

/** A call whose method resolves to the port's own declaration, through the port, a `Pick<>` of it or a subtype. */
function isWorkQueuePortMethod(callee, scope) {
    return (toResolvedSymbol(callee.getNameNode())?.getDeclarations() ?? []).some((declaration) =>
        toRepositoryPath(declaration.getSourceFile(), scope.root) === AL_WORK_QUEUE_PORT_PATH
    );
}

function isQueueTypedReceiver(receiver, scope) {
    return toTypeSymbols(receiver.getType()).some((symbol) =>
        symbol.getDeclarations().some((declaration) => isInQueuePackage(declaration, scope))
    );
}

/** A narrowed receiver such as `Pick<EnqueueResourceEntryController, 'enqueueIfAbsent'>` keeps its method's declaration. */
function isQueueDeclaredMethod(callee, scope) {
    return (toResolvedSymbol(callee.getNameNode())?.getDeclarations() ?? []).some((declaration) =>
        isInQueuePackage(declaration, scope)
    );
}

function isInQueuePackage(declaration, scope) {
    return QUEUE_PACKAGES.some((queuePackage) =>
        toRepositoryPath(declaration.getSourceFile(), scope.root).startsWith(queuePackage)
    );
}
