// Private deals need unpredictable draws in the half-open range used by computeShuffledOrder.
export function drawForDeal(): number {
    return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
}
