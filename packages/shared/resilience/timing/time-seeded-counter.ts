/**
 * Numbers that keep rising across reloads of one page: seeded from wall-clock microseconds, so what a reloaded page
 * sends still outnumbers what its peers saw before the reload.
 */
export class TimeSeededCounter {
    private last = Math.floor((performance.timeOrigin + performance.now()) * 1000);

    next(): number {
        this.last++;
        return this.last;
    }

    /** Goes on above a number this page is known to have used, for a device whose clock was set back since. */
    raiseTo(used: number): void {
        this.last = Math.max(this.last, used);
    }
}
