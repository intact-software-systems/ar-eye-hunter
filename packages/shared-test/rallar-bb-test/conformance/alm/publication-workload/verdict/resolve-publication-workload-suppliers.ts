import type { PublicationWorkloadLayoutEdges } from './decode-publication-workload-routing-evidence.ts';

/** The agents one step nearer the publisher that have an edge to `agentId`: those it stands below. */
export function resolvePublicationWorkloadParents(
    edges: PublicationWorkloadLayoutEdges,
    publisherAgentId: string,
    agentId: string
): readonly string[] {
    const steps = computeStepsFrom(edges, publisherAgentId);
    return resolvePublicationWorkloadSuppliersInLayout([edges], publisherAgentId, agentId)
        .filter((supplier) => steps.get(supplier) !== steps.get(agentId));
}

/**
 * The agents with an edge to `agentId` that a frame reaches no later than it in the same layout: in a mesh one as far
 * from the publisher can bring it a copy too. None where a layout does not reach `agentId`.
 */
export function resolvePublicationWorkloadSuppliersInLayout(
    layouts: readonly PublicationWorkloadLayoutEdges[],
    publisherAgentId: string,
    agentId: string
): readonly string[] {
    return layouts.flatMap((edges) => {
        const steps = computeStepsFrom(edges, publisherAgentId);
        const own = steps.get(agentId) ?? -1;
        return [...steps].flatMap(([hop, count]) => count <= own && edges.get(hop)?.has(agentId) === true ? [hop] : []);
    });
}

/** How many edges lie between the publisher and each agent the layout reaches. */
function computeStepsFrom(
    edges: PublicationWorkloadLayoutEdges,
    publisherAgentId: string
): ReadonlyMap<string, number> {
    const steps = new Map([[publisherAgentId, 0]]);
    // A Map's iteration takes in what is added to it on the way, so this walks breadth first.
    for (const [hop, count] of steps) {
        for (const next of edges.get(hop) ?? []) {
            if (!steps.has(next)) {
                steps.set(next, count + 1);
            }
        }
    }
    return steps;
}

/**
 * The agents with an edge to `agentId` that a frame reaches without passing it, over the edges of all the layouts
 * together: pages take a new layout in one after another, so a copy can go one edge over each.
 */
export function resolvePublicationWorkloadSuppliersAnyWay(
    layouts: readonly PublicationWorkloadLayoutEdges[],
    publisherAgentId: string,
    agentId: string
): readonly string[] {
    const reached = new Set([publisherAgentId]);
    for (const hop of reached) {
        layouts.flatMap((edges) => [...edges.get(hop) ?? []]).filter((next) => next !== agentId)
            .forEach((next) => reached.add(next));
    }
    return [...reached].filter((hop) => layouts.some((edges) => edges.get(hop)?.has(agentId) === true));
}
