/**
 * The adaptive candidate of the trial (`playground/alm/alm-live-lifetime-trial.md`, section 2, "S"). All times are the
 * latest possible server time, by which the product itself starts a lifetime and judges it.
 */
export interface StretchReport {
    readonly receiver: string;
    readonly asOfMs: number;
    readonly outcomes: readonly Readonly<{ key: string; atMs: number; arrived: boolean; }>[];
}

export interface StretchBounds {
    readonly targetMs: number;
    readonly limitMs: number;
}

interface SentValue {
    readonly startMs: number;
    readonly ttlMs: number;
}

const JUDGED_MS = 1000;
const CALM_MS = 5000;
const QUEUE_SPREAD_MS = 100;
const AGE_MARGIN = 1.25;

export class StretchRule {
    readonly #bounds: StretchBounds;
    readonly #sent = new Map<string, SentValue>();
    /** Per receiver, per value: when it was judged and whether it was kept. */
    readonly #outcomes = new Map<string, Map<string, Readonly<{ atMs: number; arrived: boolean; }>>>();
    #lastShortMs = Number.NEGATIVE_INFINITY;
    #ttlMs: number;

    constructor(bounds: StretchBounds) {
        this.#bounds = bounds;
        this.#ttlMs = bounds.targetMs;
    }

    getTtlMs(): number {
        return this.#ttlMs;
    }

    noteSent(key: string, startMs: number, ttlMs: number): void {
        this.#sent.set(key, { startMs, ttlMs });
    }

    noteReport({ receiver, asOfMs, outcomes }: StretchReport): void {
        const known = this.#outcomes.getOrInsertComputed(receiver, () => new Map());
        for (const { key, atMs, arrived } of outcomes) {
            if (this.#sent.has(key) && known.get(key)?.arrived !== true) {
                known.set(key, { atMs, arrived });
            }
        }
        if (this.#isShortOfValues(known, asOfMs)) {
            this.#lastShortMs = asOfMs;
            if (this.#toRefusedAgeSpreadMs(known, asOfMs) <= QUEUE_SPREAD_MS) {
                this.#ttlMs = this.#bounds.limitMs;
            }
            return;
        }
        if (asOfMs - this.#lastShortMs >= CALM_MS) {
            this.#ttlMs = Math.min(this.#ttlMs, this.#toCoveringMs(asOfMs));
        }
    }

    /** Of the values whose lifetime ended in the last second, fewer than half were kept. */
    #isShortOfValues(known: ReadonlyMap<string, Readonly<{ arrived: boolean; }>>, asOfMs: number): boolean {
        const due = [...this.#sent].filter(([, { startMs, ttlMs }]) => {
            const endMs = startMs + ttlMs;
            return endMs > asOfMs - JUDGED_MS && endMs <= asOfMs;
        });
        return due.filter(([key]) => known.get(key)?.arrived === true).length < due.length / 2;
    }

    #toRefusedAgeSpreadMs(
        known: ReadonlyMap<string, Readonly<{ atMs: number; arrived: boolean; }>>,
        asOfMs: number
    ): number {
        const ages = [...known].filter(([, { atMs, arrived }]) => !arrived && atMs > asOfMs - JUDGED_MS)
            .map(([key, { atMs }]) => atMs - this.#sent.get(key)!.startMs);
        return ages.length === 0 ? 0 : Math.max(...ages) - Math.min(...ages);
    }

    #toCoveringMs(asOfMs: number): number {
        const ages = [...this.#outcomes.values()].flatMap((known) =>
            [...known].filter(([, { atMs }]) => atMs > asOfMs - CALM_MS)
                .map(([key, { atMs }]) => atMs - this.#sent.get(key)!.startMs)
        );
        const coveringMs = AGE_MARGIN * Math.max(0, ...ages);
        return Math.min(this.#bounds.limitMs, Math.max(this.#bounds.targetMs, coveringMs));
    }
}
