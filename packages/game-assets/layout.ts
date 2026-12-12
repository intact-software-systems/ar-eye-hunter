/** A model pose in glTF space, relative to the layout origin. Yaw is in radians. */
export interface LayoutPlacement {
    readonly id: string;
    readonly anchor: string;
    readonly model: string;
    readonly translation: readonly [number, number, number];
    readonly yaw: number;
    readonly scale: number;
}

export interface GameLayout {
    readonly referenceSpanMetres?: number;
    readonly placements: readonly LayoutPlacement[];
}

export type GameLayouts = Readonly<Record<string, GameLayout>>;

/** A fixed room keeps its authored dimensions. Resizing a field moves only horizontal offsets. */
export function computeLayoutTranslation(
    translation: LayoutPlacement['translation'],
    referenceSpanMetres: number | undefined,
    spanMetres: number | undefined
): LayoutPlacement['translation'] {
    if (referenceSpanMetres === undefined || spanMetres === undefined) {
        return translation;
    }
    const ratio = spanMetres / referenceSpanMetres;
    return [translation[0] * ratio, translation[1], translation[2] * ratio];
}
