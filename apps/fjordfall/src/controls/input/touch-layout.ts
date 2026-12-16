export const stickSizes = [92, 108, 132] as const;
export const actionSizes = [44, 50, 56] as const;
export interface TouchLayout {
    readonly left: boolean;
    readonly stick: typeof stickSizes[number];
    readonly action: typeof actionSizes[number];
}
export const defaultLayout: TouchLayout = { left: false, stick: 108, action: 44 };

export function decodeTouchLayout(value: unknown): TouchLayout {
    if (
        !value || typeof value !== 'object' || !('left' in value) || typeof value.left !== 'boolean' ||
        !('stick' in value) || !('action' in value)
    ) {
        return defaultLayout;
    }
    const stick = stickSizes.find((size) => size === value.stick);
    const action = actionSizes.find((size) => size === value.action);
    return stick && action ? { left: value.left, stick, action } : defaultLayout;
}

export function stickMotion(x: number, y: number, diameter: number) {
    const range = Math.max(diameter / 2 - 16, Math.hypot(x, y), 1);
    const travel = Math.max(0, diameter / 2 - 24);
    return { sideways: x / range, forward: -y / range, x: x / range * travel, y: y / range * travel };
}

export const themes = ['Dark', 'Light', 'High contrast'] as const;
export type Theme = typeof themes[number];
export function decodeTheme(value: unknown): Theme {
    if (typeof value !== 'string') {
        return 'Dark';
    }
    return themes.find((theme) => theme === value) ?? 'Dark';
}
