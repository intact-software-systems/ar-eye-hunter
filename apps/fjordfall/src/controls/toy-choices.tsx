import { computeVolume } from '../drawing/extrusion.ts';
import type { OutlinePreview } from '../world/studio/outline-preview.ts';
import type { OutlineProps } from './outline-tools.tsx';
import { ProfileThumbnail } from './profile-thumbnail.tsx';

interface ToyProps extends OutlineProps {
    readonly polish: NonNullable<OutlinePreview['polish']>;
}

const flatLabels = { Sculpt: 'Tapered', Plush: 'Round', Blocky: 'My original' };

export function ToyChoices({ studio, preview, polish }: ToyProps) {
    const { choices, shape, after } = polish;
    const labels = polish.flatPaint ? flatLabels : { Sculpt: 'Clay', Plush: 'Plush', Blocky: 'Blocky' };
    const before = after.sketch !== preview.model.sketch;
    return (
        <aside className="inspector workshop-panel outline-tools" aria-label="Polish preview">
            <div
                className="outline-profiles toy-choices"
                style={{ gridTemplateColumns: 'repeat(' + choices.length + ', minmax(0, 1fr))' }}
            >
                {choices.map(({ name, model }) => {
                    const base = model.sketch;
                    const label = (name === 'Sculpt' || name === 'Plush' || name === 'Blocky')
                        ? labels[name]
                        : name;
                    return (
                        <button
                            key={name}
                            aria-label={label}
                            aria-pressed={!before && shape === name}
                            onClick={() => studio.outline(name)}
                        >
                            <ProfileThumbnail
                                option={{
                                    base,
                                    volume: computeVolume(base),
                                    profile: name === 'Blocky' ? 'Blocky' : 'Soft',
                                    cutawayRow: undefined
                                }}
                            />
                            {label}
                        </button>
                    );
                })}
            </div>
            {!polish.flatPaint && (
                <div className="row">
                    <button
                        disabled={!polish.canProject || before || shape === 'Blocky'}
                        aria-pressed={shape !== 'Blocky' && polish.front}
                        onClick={() => studio.outline('front')}
                    >
                        Front only
                    </button>
                    <button onClick={() => studio.outline('compare')}>
                        {before ? 'Show polished' : 'Show original'}
                    </button>
                </div>
            )}
            <div className="row">
                <button onClick={() => studio.outline('cancel')}>Cancel preview</button>
                {!!preview.regions.length && <button onClick={() => studio.outline('try-round')}>Check holes</button>}
                <button className="primary" disabled={before} onClick={() => studio.outline('accept')}>
                    Use shape
                </button>
            </div>
        </aside>
    );
}
