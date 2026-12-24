import { toError } from '@shared/resilience/to-error.ts';

/** Well below the 5 s between two periodic stats and the 3 s a recipe gives its `stats` command. */
const ANSWER_BOUND_MS = 1_500;
/** A page that never answers is asked no more than this often: each asking holds on to what it waits for. */
const MAX_UNSETTLED = 3;

export namespace BoundedPageReading {
    export interface Input<Value> {
        /** The block of `stats.rallar` the reading fills; it opens each failure. */
        readonly block: string;
        /** `undefined` on a runtime that drives no Rallar page. */
        readonly read: (() => Promise<Value | undefined>) | undefined;
    }

    export interface Outcome<Value> {
        /** `undefined` before the page connects, and after a failure. */
        readonly value: Value | undefined;
        readonly failure: string | undefined;
    }
}

/** One of the page's readings, which can fail or never settle: neither rejects, and neither outlasts the bound. */
export class BoundedPageReading<Value> {
    private readonly input: BoundedPageReading.Input<Value>;
    private unsettled = 0;

    constructor(input: BoundedPageReading.Input<Value>) {
        this.input = input;
    }

    async read(): Promise<BoundedPageReading.Outcome<Value>> {
        const { block, read } = this.input;
        const late = { value: undefined, failure: `${block}: no answer within ${ANSWER_BOUND_MS} ms` };
        if (read === undefined) {
            return { value: undefined, failure: undefined };
        }
        if (this.unsettled >= MAX_UNSETTLED) {
            return late;
        }
        this.unsettled += 1;
        const bound = Promise.withResolvers<BoundedPageReading.Outcome<Value>>();
        const timeout = setTimeout(() => bound.resolve(late), ANSWER_BOUND_MS);
        const settled = read().then(
            (value) => ({ value, failure: undefined }),
            (caught) => ({ value: undefined, failure: `${block}: ${toError(caught).message}` })
        ).finally(() => {
            this.unsettled -= 1;
            clearTimeout(timeout);
        });
        return await Promise.race([settled, bound.promise]);
    }
}
