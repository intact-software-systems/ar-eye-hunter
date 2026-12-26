/**
 * MurmurHash3's 32-bit finalizer, unsigned: hashes that lie close together, as those of texts that differ in one
 * character can, come out far apart, and the same on every machine.
 */
export function toMixedBits(hash: number): number {
    const high = Math.imul(hash ^ (hash >>> 16), 0x85eb_ca6b);
    const low = Math.imul(high ^ (high >>> 13), 0xc2b2_ae35);
    return (low ^ (low >>> 16)) >>> 0;
}
