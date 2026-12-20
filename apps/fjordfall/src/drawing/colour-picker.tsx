import { useState } from 'react';

import type { Drawing } from '../layers/drawing-layers.ts';
import { ProjectionCanvas } from '../layers/projection/projection-canvas.tsx';
import { inkBounds } from '../layers/selection/drawing-selection.ts';
import type { Studio } from '../world/studio.ts';
import { colourThemes, previewTheme } from './colour-theme.ts';
import { GRID_SIZE } from './extrusion.ts';

interface PickerProps {
    readonly studio: Studio;
    readonly layer: string;
    readonly drawing: Drawing;
    readonly stale: () => string;
    readonly finish: () => void;
    readonly cancel: () => void;
}

const scopes = ['Whole drawing', 'Layer', 'Part'] as const;

export function ColourPicker({ studio, layer, drawing, stale, finish, cancel }: PickerProps) {
    const [scope, select] = useState<typeof scopes[number]>('Whole drawing');
    const [theme, choose] = useState<keyof typeof colourThemes>('Aurora');
    const [point, pick] = useState(-1);
    const [notice, warn] = useState('');
    const layers = drawing.layers ?? [];
    const index = layers.findIndex((sheet) => sheet.id === layer);
    const active = layers[index];
    const target = scope === 'Whole drawing' ? 'All' : scope === 'Layer' ? { layer } : { layer, point };
    const preview = previewTheme(drawing, theme, target);
    const error = stale() || preview.error;
    const covered = scope !== 'Whole drawing' && active?.visible &&
        layers.slice(index + 1).some((above) =>
            above.visible && above.grid.some((ink, pixel) => ink && active.grid[pixel])
        );
    const isolated = covered ? preview.drawing.layers?.[index] : undefined;
    function keep() {
        if (error || stale()) {
            return;
        }
        if (studio.paint(preview.drawing)) {
            finish();
        }
        else {
            warn(studio.snapshot().notice || 'Could not keep colours.');
        }
    }
    return (
        <>
            <ScopeButtons scope={scope} layered={!!active} select={select} />
            <PalettePreview
                key={isolated?.id}
                palette={preview.drawing.palette}
                grid={isolated?.grid ?? preview.drawing.grid}
                pick={scope === 'Part' ? pick : undefined}
            />
            <ThemeButtons theme={theme} choose={choose} />
            <small role="status">
                {isolated && 'Showing only ' + isolated.name + '. '}
                {error || notice || scopeHint(scope, active?.name, !!isolated)}
            </small>
            <div className="selection-controls">
                <button onClick={cancel}>Cancel</button>
                <button className="primary" disabled={!!error} onClick={keep}>Keep colours</button>
            </div>
        </>
    );
}

interface ScopeProps {
    readonly scope: typeof scopes[number];
    readonly layered: boolean;
    readonly select: (scope: typeof scopes[number]) => void;
}

function ScopeButtons({ scope, layered, select }: ScopeProps) {
    return (
        <div className="selection-controls colour-scope">
            {scopes.map((name) =>
                (name !== 'Layer' || layered) && (
                    <button
                        key={name}
                        aria-pressed={scope === name}
                        onClick={() => select(name)}
                    >
                        {name}
                    </button>
                )
            )}
        </div>
    );
}

function scopeHint(scope: typeof scopes[number], name: string | undefined, isolated: boolean) {
    switch (scope) {
        case 'Whole drawing':
            return 'Changes visible, unlocked layers.';
        case 'Layer':
            return isolated ? '' : name;
        case 'Part':
            return isolated ? 'Tap a part.' : 'Tap a part on ' + (name ?? 'your drawing') + '.';
    }
}

interface ThemeProps {
    readonly theme: keyof typeof colourThemes;
    readonly choose: (theme: keyof typeof colourThemes) => void;
}

function ThemeButtons({ theme, choose }: ThemeProps) {
    return (
        <div className="colour-themes">
            {Object.entries(colourThemes).map(([name, colours]) => (
                <button
                    key={name}
                    aria-pressed={name === theme}
                    onClick={() => choose(name as keyof typeof colourThemes)}
                >
                    <span>{colours.map((colour) => <i key={colour} style={{ background: colour }} />)}</span>
                    {name}
                </button>
            ))}
        </div>
    );
}

interface PreviewProps {
    readonly palette: Drawing['palette'];
    readonly grid: readonly number[];
    readonly pick?: (point: number) => void;
}
function PalettePreview({ palette, grid, pick }: PreviewProps) {
    const [area] = useState(() => {
        const { left, top, width, height } = inkBounds(grid);
        const blocks = Array.from({ length: width * height }, (_, i) => {
            const point = (top + Math.floor(i / width)) * GRID_SIZE + left + i % width;
            return grid[point] ? point : -1;
        });
        return { blocks, width, height };
    });
    const view = { ...area, inks: area.blocks.map((point) => grid[point] ?? 0) };
    return (
        <div className="palette-preview">
            <ProjectionCanvas
                side="Palette preview"
                view={view}
                palette={palette}
                apply={(points) => pick?.(view.blocks[points[0]] ?? -1)}
            />
        </div>
    );
}
