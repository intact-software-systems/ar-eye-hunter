/** `nothing-to-count` where the whole is 0, since a 0 or a missing value would read as a measured one. */
export type AlmSevereShare = number | 'nothing-to-count';

export function computeAlmSevereShare(part: number, whole: number): AlmSevereShare {
    return whole === 0 ? 'nothing-to-count' : part / whole;
}
