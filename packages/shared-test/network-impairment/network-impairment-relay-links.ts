import { Either } from '@shared/resilience/Either.ts';

import {
    createNetworkImpairmentLink,
    validateNetworkImpairmentLinkDefinition,
    type NetworkImpairmentLink,
    type NetworkImpairmentLinkCounts,
    type NetworkImpairmentLinkKind,
    type NetworkImpairmentUnitCount
} from './create-network-impairment-link.ts';
import type { NetworkImpairment } from './network-impairment.ts';

/** What a relay's links did since its impairment was last set. */
export interface NetworkImpairmentRelayCounts {
    /** Every link since then, those of connections that have ended among them. */
    readonly total: NetworkImpairmentLinkCounts;
    /** Each link that can still carry a unit, by its name. */
    readonly byLinkName: ReadonlyMap<string, NetworkImpairmentLinkCounts>;
}

const NO_UNITS: NetworkImpairmentUnitCount = { units: 0, bytes: 0 };
const NO_LINK_COUNTS: NetworkImpairmentLinkCounts = {
    offered: NO_UNITS,
    released: NO_UNITS,
    lost: NO_UNITS,
    queueDropped: NO_UNITS
};
const FNV_1A_32_OFFSET_BASIS = 0x811C9DC5;
const FNV_1A_32_PRIME = 0x01000193;

/**
 * The links of one relay: one per named direction, all of one kind and under one impairment that can be replaced
 * while the relay runs. A link is created when its name is first asked for. Its seed is the 32-bit FNV-1a hash of
 * the text `<impairment seed>/<link name>`, so two links of a relay follow different sequences, and a link with the
 * same name under the same impairment follows the same sequence in every run, whatever ports the run was given.
 */
export class NetworkImpairmentRelayLinks {
    readonly #kind: NetworkImpairmentLinkKind;
    readonly #linkByName = new Map<string, NetworkImpairmentLink>();
    #impairment: NetworkImpairment;
    #retiredCounts = NO_LINK_COUNTS;

    private constructor(kind: NetworkImpairmentLinkKind, impairment: NetworkImpairment) {
        this.#kind = kind;
        this.#impairment = impairment;
    }

    /** Left names every issue of an impairment a link of this kind cannot apply. */
    static create(
        kind: NetworkImpairmentLinkKind,
        impairment: NetworkImpairment
    ): Either<readonly string[], NetworkImpairmentRelayLinks> {
        const issues = validateNetworkImpairmentLinkDefinition({ kind, impairment });
        return issues.length > 0
            ? Either.ofLeft(issues)
            : Either.ofRight(new NetworkImpairmentRelayLinks(kind, impairment));
    }

    /**
     * Replaces the impairment of every link from the next unit on: each link starts again at its seed's beginning
     * and the counts start again at zero. A refused impairment changes nothing; left names every issue.
     */
    setImpairment(impairment: NetworkImpairment): Either<readonly string[], NetworkImpairment> {
        const issues = validateNetworkImpairmentLinkDefinition({ kind: this.#kind, impairment });
        if (issues.length > 0) {
            return Either.ofLeft(issues);
        }
        this.#impairment = impairment;
        this.#linkByName.clear();
        this.#retiredCounts = NO_LINK_COUNTS;
        return Either.ofRight(impairment);
    }

    getLink(linkName: string): NetworkImpairmentLink {
        const held = this.#linkByName.get(linkName);
        if (held !== undefined) {
            return held;
        }
        const seed = computeNetworkImpairmentLinkSeed(this.#impairment.seed, linkName);
        const link = createNetworkImpairmentLink({ kind: this.#kind, impairment: { ...this.#impairment, seed } }).fold(
            (issues) => {
                throw new Error(`A validated impairment was refused for link ${linkName}: ${issues.join('; ')}`);
            },
            (created) => created
        );
        this.#linkByName.set(linkName, link);
        return link;
    }

    /** Forgets a link that will carry no more units; what it did stays in the total. */
    retireLink(linkName: string): void {
        const link = this.#linkByName.get(linkName);
        if (link !== undefined) {
            this.#retiredCounts = addLinkCounts(this.#retiredCounts, link.getCounts());
            this.#linkByName.delete(linkName);
        }
    }

    getCounts(): NetworkImpairmentRelayCounts {
        const byLinkName = new Map([...this.#linkByName].map(([linkName, link]) => [linkName, link.getCounts()]));
        return { total: [...byLinkName.values()].reduce(addLinkCounts, this.#retiredCounts), byLinkName };
    }
}

/** The seed of one named link under an impairment's seed: the 32-bit FNV-1a hash of `<seed>/<link name>`. */
export function computeNetworkImpairmentLinkSeed(impairmentSeed: number, linkName: string): number {
    const text = `${impairmentSeed}/${linkName}`;
    let hash = FNV_1A_32_OFFSET_BASIS;
    for (let index = 0; index < text.length; index += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(index), FNV_1A_32_PRIME) >>> 0;
    }
    return hash;
}

function addLinkCounts(
    counts: NetworkImpairmentLinkCounts,
    added: NetworkImpairmentLinkCounts
): NetworkImpairmentLinkCounts {
    return {
        offered: addUnitCount(counts.offered, added.offered),
        released: addUnitCount(counts.released, added.released),
        lost: addUnitCount(counts.lost, added.lost),
        queueDropped: addUnitCount(counts.queueDropped, added.queueDropped)
    };
}

function addUnitCount(
    count: NetworkImpairmentUnitCount,
    added: NetworkImpairmentUnitCount
): NetworkImpairmentUnitCount {
    return { units: count.units + added.units, bytes: count.bytes + added.bytes };
}
