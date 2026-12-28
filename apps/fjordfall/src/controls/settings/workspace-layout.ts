import { tools } from '../../drawing/board/stroke.ts';

export const workspaceTools = {
    Draw: ['Live 3D', 'Grid', 'Fit', 'Mirror', ...tools],
    Create: ['Shape', 'Parts', 'Abilities', 'Animate', 'Raise', 'Carve', 'Smooth', 'Paint', 'Orbit', 'Pan'],
    Build: ['Games', 'Terrain', 'Next object', 'Previous', 'Deselect']
} as const;
export type WorkspacePins = {
    readonly [Mode in keyof typeof workspaceTools]: readonly typeof workspaceTools[Mode][number][];
};
export const presets = {
    Explorer: {
        Draw: ['Fit', 'Live 3D', 'Grid'],
        Create: ['Orbit', 'Pan', 'Abilities'],
        Build: ['Next object', 'Previous', 'Deselect']
    },
    Creator: {
        Draw: ['Live 3D', 'Mirror', 'Grid'],
        Create: ['Shape', 'Paint', 'Abilities'],
        Build: ['Next object', 'Terrain', 'Games']
    },
    Sculptor: {
        Draw: ['Mirror', 'Grid', 'Fit'],
        Create: ['Raise', 'Carve', 'Smooth'],
        Build: ['Next object', 'Deselect', 'Terrain']
    },
    Animator: {
        Draw: ['Live 3D', 'Fit', 'Eraser'],
        Create: ['Animate', 'Parts', 'Abilities'],
        Build: ['Previous', 'Next object', 'Deselect']
    },
    'World builder': {
        Draw: ['Rectangle', 'Line', 'Fill'],
        Create: ['Pan', 'Raise', 'Paint'],
        Build: ['Terrain', 'Next object', 'Games']
    },
    'Game designer': {
        Draw: ['Grid', 'Rectangle', 'Fill'],
        Create: ['Abilities', 'Animate', 'Parts'],
        Build: ['Games', 'Terrain', 'Next object']
    }
} as const satisfies Record<string, WorkspacePins>;
export interface WorkspaceLayout {
    readonly advanced: boolean;
    readonly preset: keyof typeof presets;
    readonly pins: WorkspacePins;
}
export const defaultWorkspace: WorkspaceLayout = { advanced: false, preset: 'Creator', pins: presets.Creator };

function validSlots<T extends string>(value: unknown, choices: readonly T[]): value is readonly T[] {
    return Array.isArray(value) && value.length === 3 && new Set(value).size === 3 &&
        Array.from(value).every((item) => choices.includes(item));
}
export function decodeWorkspace(value: unknown): WorkspaceLayout {
    if (
        !value || typeof value !== 'object' || !('advanced' in value) || typeof value.advanced !== 'boolean' ||
        !('preset' in value) || !('pins' in value)
    ) {
        return defaultWorkspace;
    }
    const preset = presetNames.find((name) => name === value.preset);
    const pins = value.pins;
    if (
        !preset || !pins || typeof pins !== 'object' ||
        !('Draw' in pins) || !validSlots(pins.Draw, workspaceTools.Draw) ||
        !('Create' in pins) || !validSlots(pins.Create, workspaceTools.Create) ||
        !('Build' in pins) || !validSlots(pins.Build, workspaceTools.Build)
    ) {
        return defaultWorkspace;
    }
    return { advanced: value.advanced, preset, pins: { Draw: pins.Draw, Create: pins.Create, Build: pins.Build } };
}
export const presetNames = Object.keys(presets) as (keyof typeof presets)[];
export function assignPin<T extends string>(slots: readonly T[], index: number, tool: T) {
    return slots.map((pin, i) => i === index ? tool : pin === tool ? slots[index] : pin);
}
