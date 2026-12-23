import type { SessionRouteView } from './session-route-view.ts';

/**
 * EXPERIMENT, never merge. One rule for the three places that write a unicast live message (an RTC signal, or the
 * server's own unicast) to a session's socket, chosen once at process start by `ROUTE_RULE`:
 *
 * - `today`: nothing here is asked; the database read decides as on the branch this was cut from.
 * - `drop`: the view decides. `here` writes; `uncertain` writes nothing and publishes nothing; `elsewhere`, or no open
 *   socket, writes nothing here and leaves the message to the publication.
 * - `newest`: as `drop`, except that a socket whose route is uncertain only because an older connection's holder has
 *   not answered, while this process's own lease is valid, is written as `here`.
 *
 * Module state, because the notice subscriber is built before the handover exists and the three sites share no owner.
 */
export type RouteRule = 'today' | 'drop' | 'newest';

/** Where a write was decided: the sender's process, a process that received the notice, the server's own unicast. */
export type RouteRuleSite = 'relay' | 'subscriber' | 'server-unicast';

/** `not-here`: this process holds no open socket of the session that the view counts as its connection. */
export type RouteRuleDecision = 'write' | 'refuse' | 'not-here';

type ResolveRouteCause = (sessionId: string, generationId: string) => SessionRouteView.RouteCause;

interface RouteRuleSocket {
    readonly generationId: string;
    readonly isOpen: boolean;
}

const ROUTE_RULES: readonly RouteRule[] = ['today', 'drop', 'newest'];
const routeRule = readRouteRule(process.env.ROUTE_RULE);
let resolveRouteCause: ResolveRouteCause | undefined;

function readRouteRule(value: string | undefined): RouteRule {
    const rule = ROUTE_RULES.find((candidate) => candidate === (value ?? 'today'));
    if (rule === undefined) {
        throw new TypeError(`ROUTE_RULE is one of ${ROUTE_RULES.join(', ')}; got ${value}`);
    }
    return rule;
}

export function getRouteRule(): RouteRule {
    return routeRule;
}

/** Once per process, when its handover exists; prints the rule so a run can show that every process took it. */
export function installRouteRuleView(resolve: ResolveRouteCause): void {
    resolveRouteCause = resolve;
    console.log(`ROUTE-RULE ${routeRule} ${Date.now()}`);
}

/**
 * For `drop` and `newest` only; a caller under `today` does not ask. A refusal prints
 * `ROUTE-DROP <sessionId> <cause> <site> <epochMs>`, cause `awaited-holders` or `own-lease`.
 */
export function decideRouteRule(
    sessionId: string,
    socket: RouteRuleSocket | undefined,
    site: RouteRuleSite
): RouteRuleDecision {
    if (routeRule === 'today') {
        throw new TypeError('The route rule is not asked while the database read decides.');
    }
    if (resolveRouteCause === undefined) {
        throw new TypeError('The route rule was asked before the session route view was installed.');
    }
    if (socket === undefined || !socket.isOpen) {
        return 'not-here';
    }
    const cause = resolveRouteCause(sessionId, socket.generationId);
    if (cause === 'elsewhere') {
        return 'not-here';
    }
    if (cause === 'here' || (cause === 'awaited-holders' && routeRule === 'newest')) {
        return 'write';
    }
    console.log(`ROUTE-DROP ${sessionId} ${cause} ${site} ${Date.now()}`);
    return 'refuse';
}
