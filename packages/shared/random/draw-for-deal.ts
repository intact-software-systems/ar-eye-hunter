/** An unpredictable draw from 0 up to but not including 1, for a shuffle whose order stays hidden and for dice. */
export function drawForDeal(): number {
    return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}
