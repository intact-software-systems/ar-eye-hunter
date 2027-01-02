/** An unpredictable draw from 0 up to but not including 1, for a `computeShuffledOrder` whose order stays hidden. */
export function drawForDeal(): number {
    return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}
