export const explorerGestures = ['Wave', 'Crouch', 'Celebrate'] as const;
export type ExplorerGesture = typeof explorerGestures[number];

export interface GesturePose {
    readonly name: ExplorerGesture;
    readonly progress: number;
}
