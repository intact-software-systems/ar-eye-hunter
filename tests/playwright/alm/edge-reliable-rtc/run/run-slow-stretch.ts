import { resolveMostReliedPage, type EdgeTrialLinks, type EdgeTrialReliedPage } from './resolve-most-relied-page.ts';

/**
 * The page the most others rely on, chosen as the stretch begins, runs this many times slower for a while: the browser
 * holds its thread back. For a room that nobody leaves; one page joins half-way, so that the server has signalling to
 * hand on while the room is at its worst.
 */
export interface EdgeTrialSlowStretch {
    readonly timesSlower: number;
    /** From the first send. */
    readonly fromMs: number;
    readonly forMs: number;
}

export interface EdgeTrialSlowPage extends EdgeTrialReliedPage {
    /** Of the whole room, just before the stretch and just after it. */
    readonly linksBefore: EdgeTrialLinks;
    readonly linksAfter: EdgeTrialLinks;
    readonly slowedAtMs: number;
    readonly freedAtMs: number;
}

export interface RunSlowStretchInput {
    readonly stretch: EdgeTrialSlowStretch;
    readonly startedAtMs: number;
    readonly nowMs: () => number;
    readonly waitUntil: (atMs: number) => Promise<void>;
    readonly readLinks: () => Promise<EdgeTrialLinks>;
    /** 1 gives the page its own speed back. */
    readonly slowPage: (name: string, timesSlower: number) => Promise<void>;
    readonly join: () => Promise<void>;
}

export async function runSlowStretch(input: RunSlowStretchInput): Promise<EdgeTrialSlowPage> {
    const { stretch: { timesSlower, fromMs, forMs }, startedAtMs, nowMs, waitUntil, readLinks, slowPage, join } = input;
    await waitUntil(startedAtMs + fromMs);
    const linksBefore = await readLinks();
    const relied = resolveMostReliedPage(linksBefore);
    await slowPage(relied.name, timesSlower);
    const slowedAtMs = nowMs();
    await waitUntil(slowedAtMs + forMs / 2);
    const joined = join();
    await waitUntil(slowedAtMs + forMs);
    await slowPage(relied.name, 1);
    const freedAtMs = nowMs();
    await joined;
    return { ...relied, linksBefore, linksAfter: await readLinks(), slowedAtMs, freedAtMs };
}
