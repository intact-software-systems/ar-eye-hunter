interface LimbBend {
    readonly flexion: number;
    readonly bend: number;
}

/** Joint flexion and the upper segment's offset from the line to the target. */
export function computeLimbBend(upper: number, lower: number, distanceSquared: number): LimbBend {
    const cosine = (distanceSquared - upper * upper - lower * lower) / (2 * upper * lower);
    const flexion = Math.acos(Math.min(1, Math.max(-1, cosine)));
    const bend = Math.atan2(lower * Math.sin(flexion), upper + lower * Math.cos(flexion));
    return { flexion, bend };
}
