/**
 * Numbers that keep rising across reloads of one page: seeded from wall-clock microseconds, so a reloaded seat's
 * joins, commands and previews still outnumber the ones its peers saw before the reload.
 */
export class TimeSeededCounter {
    private last = Math.floor((performance.timeOrigin + performance.now()) * 1000);

    next(): number {
        this.last++;
        return this.last;
    }
}
