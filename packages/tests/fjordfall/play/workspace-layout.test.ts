import { expect, it } from 'vitest';
import { assignPin, decodeWorkspace, defaultWorkspace, presets, workspaceTools } from '../../../../apps/fjordfall/src/controls/settings/workspace-layout.ts';

it('offers six distinct advanced layouts with three supported shortcuts in every workspace', () => {
    expect(defaultWorkspace.advanced).toBe(false);
    expect(Object.keys(presets)).toEqual(['Explorer', 'Creator', 'Sculptor', 'Animator', 'World builder', 'Game designer']);
    expect(new Set(Object.values(presets).map((p) => JSON.stringify(p))).size).toBe(6);
    for (const [preset, pins] of Object.entries(presets)) {
        const layout = { advanced: true, preset, pins };
        expect(decodeWorkspace(layout)).toEqual(layout);
        for (const mode of ['Draw', 'Create', 'Build'] as const) {
            expect(new Set(pins[mode]).size).toBe(3);
            expect(pins[mode]).toHaveLength(3);
            for (const tool of pins[mode]) {
                expect(workspaceTools[mode]).toContain(tool);
            }
        }
    }
});
it('swaps an already pinned tool without moving any other shortcut or editing the preset', () => {
    const before = presets.Sculptor;
    const changed = assignPin(before.Create, 0, 'Smooth');
    expect(changed).toEqual(['Smooth', 'Carve', 'Raise']);
    expect(before.Create).toEqual(['Raise', 'Carve', 'Smooth']);
    expect(assignPin(changed, 1, 'Animate')).toEqual(['Smooth', 'Animate', 'Raise']);
    const layout = { advanced: false, preset: 'Sculptor', pins: { ...before, Create: changed } };
    expect(decodeWorkspace(layout)).toEqual(layout);
});
it('falls back to simple for malformed device state and never imports unrecognised actions', () => {
    for (
        const value of [
            null,
            {},
            { ...defaultWorkspace, advanced: 1 },
            { ...defaultWorkspace, preset: 'toString' },
            { ...defaultWorkspace, pins: null },
            ...[[1, 2, 3], ['Brush', 'Brush', 'Fill'], ['Animate', 'Grid', 'Fit'], ['Fit'], ['Brush', 'Grid', 'Fit', 'Fill']].map((Draw) => ({
                ...defaultWorkspace,
                pins: { ...presets.Creator, Draw }
            }))
        ]
    ) {
        expect(decodeWorkspace(value)).toEqual(defaultWorkspace);
    }
});
it('rejects sparse shortcut slots even if both other tools are valid', () => {
    const Draw = ['Pencil', 'Brush', 'Fit'];
    delete Draw[1];
    expect(decodeWorkspace({ ...defaultWorkspace, advanced: true, pins: { ...presets.Creator, Draw } })).toEqual(defaultWorkspace);
});
