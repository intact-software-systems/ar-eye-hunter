/** A model pose in glTF space, relative to the layout origin. Yaw is in radians. */
export interface LayoutPlacement {
    readonly id: string;
    readonly anchor: string;
    readonly model: string;
    readonly translation: readonly [number, number, number];
    readonly yaw: number;
    readonly scale: number;
}

export type GameLayouts = Readonly<Record<string, readonly LayoutPlacement[]>>;
