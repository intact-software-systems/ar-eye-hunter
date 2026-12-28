import { palette } from '../../drawing/palette.ts';
import { PresetLibrary } from '../../library/preset-library.tsx';
import {
    isFinishFile,
    readFinishFile,
    type FinishFile
} from '../storage/finish-file.ts';
import {
    isPatternFile,
    readPatternFile,
    type PatternFile
} from '../storage/pattern-file.ts';
import type { PixelPattern } from './pixel-pattern.ts';

interface LibraryProps {
    readonly current?: PixelPattern;
    readonly usePattern?: (pattern: PixelPattern) => void;
}
function Thumbnail({ pattern }: { pattern: PixelPattern; }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 4 4" style={{ transform: 'rotate(' + pattern.turns * 90 + 'deg)' }}>
            {pattern.tile.map((ink, i) =>
                ink
                    ? (
                        <rect
                            key={i}
                            x={i % 4}
                            y={Math.floor(i / 4)}
                            width={1}
                            height={1}
                            fill={palette[ink - 1].colour}
                        />
                    )
                    : null
            )}
        </svg>
    );
}

export function PatternLibrary({ current, usePattern }: LibraryProps) {
    return (
        <PresetLibrary<PatternFile>
            collection="patterns"
            validate={isPatternFile}
            readFile={readPatternFile}
            create={current ? (name) => ({ format: 'fjordfall-pattern-v1', name, pattern: current }) : undefined}
            apply={usePattern
                ? (file) => usePattern(file.pattern)
                : undefined}
            describe={(file) => (
                <>
                    <Thumbnail pattern={file.pattern} />
                    <small>{file.pattern.scale}× · {file.pattern.channel}</small>
                </>
            )}
        />
    );
}

interface FinishLibraryProps {
    readonly current?: Omit<FinishFile, 'name' | 'format'>;
    readonly apply?: (file: FinishFile) => void;
}
export function FinishLibrary({ current, apply }: FinishLibraryProps) {
    return (
        <PresetLibrary<FinishFile>
            collection="finishes"
            validate={isFinishFile}
            readFile={readFinishFile}
            create={current ? (name) => ({ format: 'fjordfall-finish-v1', name, ...current }) : undefined}
            apply={apply}
            describe={({ properties, effect }) => (
                <small>
                    {properties.style && properties.style + ' · '}
                    {effect === 'None' ? 'Still' : effect} · {properties.transparency}% transparent ·{' '}
                    {properties.gloss}% gloss · {properties.reflection}% reflection
                </small>
            )}
        />
    );
}
