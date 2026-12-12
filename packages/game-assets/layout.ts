/** An authored pose in glTF space, relative to the layout origin. Yaw is in radians. */
export interface LayoutAnchor {
    readonly id: string;
    readonly anchor: string;
    readonly translation: readonly [number, number, number];
    readonly yaw: number;
    readonly scale: number;
}

export interface LayoutPlacement extends LayoutAnchor {
    readonly model: string;
}

/** Six-digit hexadecimal colours for the hemisphere and directional key. */
export interface LayoutEnvironment {
    readonly sky: string;
    readonly ground: string;
    readonly key: string;
}

export interface GameLayout {
    readonly environment?: LayoutEnvironment;
    readonly referenceSpanMetres?: number;
    readonly placements: readonly LayoutPlacement[];
}

export type GameLayouts = Readonly<Record<string, GameLayout>>;

/** A fixed room keeps its authored dimensions. Resizing a field moves only horizontal offsets. */
export function computeLayoutTranslation(
    translation: LayoutAnchor['translation'],
    referenceSpanMetres: number | undefined,
    spanMetres: number | undefined
): LayoutAnchor['translation'] {
    if (referenceSpanMetres === undefined || spanMetres === undefined) {
        return translation;
    }
    const ratio = spanMetres / referenceSpanMetres;
    return [translation[0] * ratio, translation[1], translation[2] * ratio];
}
