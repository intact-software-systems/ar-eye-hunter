import { useRef, useState } from 'react';

import { DepthSlider } from '../drawing/depth.tsx';
import { computeVolume, GRID_SIZE } from '../drawing/extrusion.ts';
import { canAdjustOutlineDepth } from '../drawing/outline-volume.ts';
import { colourNames } from '../drawing/palette.ts';
import { DrawingPixels } from '../layers/drawing-pixels.tsx';
import type { Studio } from '../world/studio.ts';
import { canPolishPreview, type OutlinePreview } from '../world/studio/outline-preview.ts';
import { ProfileThumbnail } from './profile-thumbnail.tsx';
import { RegionThickness } from './region-thickness.tsx';
import './outline-tools.css';

interface OutlineProps {
    readonly studio: Studio;
    readonly preview: OutlinePreview;
}

export function OutlineTools({ studio, preview }: OutlineProps) {
    const { choice, blocked, repair, joined, regions, previous } = preview;
    const { draftSource } = studio.snapshot();
    const openings = useRef<HTMLDivElement>(null);
    const adjustable = !!draftSource && canAdjustOutlineDepth(draftSource);
    const [panel, show] = useState<'preview' | 'region' | 'back'>('preview');
    if (preview.polish) {
        return <ToyChoices studio={studio} preview={preview} polish={preview.polish} />;
    }
    if (panel === 'region' && choice.profile === 'Soft') {
        return (
            <RegionThickness
                effects={adjustable && !blocked}
                studio={studio}
                preview={preview}
                back={() => show('back')}
            />
        );
    }
    return (
        <aside className="inspector workshop-panel outline-tools" aria-label="Shape preview">
            <div className="row">
                <button onClick={() => studio.outline('cancel')}>Cancel preview</button>
                {adjustable && canPolishPreview(preview) && (
                    <button onClick={() => studio.outline('polish')}>Polish 3D</button>
                )}
                <button className="primary" disabled={!!blocked} onClick={() => studio.outline('accept')}>
                    {joined ? 'Use joined shape' : 'Use shape'}
                </button>
            </div>
            <div className="workshop-tools">
                <strong role="status">
                    {blocked ? 'Preview copy · ' + blocked : 'Preview · Drag to turn your model'}
                </strong>
                <AngleComparison
                    studio={studio}
                    preview={preview}
                    adjustable={adjustable}
                    open={() => openings.current?.scrollIntoView({ block: 'start' })}
                />
                {adjustable && canPolishPreview(preview) && (
                    <button onClick={() => studio.outline('try shapes')}>Try shapes</button>
                )}
                <Profiles studio={studio} preview={preview} />
                {choice.profile === 'Soft' && adjustable && (
                    <DepthSlider
                        label="Depth limit"
                        current={preview.model.sketch.depth}
                        resize={(depth) => studio.outline({ depth })}
                    />
                )}
                {repair && (
                    <button aria-pressed={joined} onClick={() => studio.outline('join')}>
                        {joined ? 'Leave gaps open' : 'Preview join'} · {repair.gaps.length}{' '}
                        {repair.gaps.length === 1 ? 'gap' : 'gaps'}
                    </button>
                )}
                {choice.profile === 'Blocky' && <small>Original depth with no added fill.</small>}
                {choice.profile === 'Hollow' && (
                    <small>The gold line marks the enlarged slice. The shell is empty inside.</small>
                )}
                {(regions.length > 0 || repair) && (
                    <div ref={openings}>
                        <RegionMap studio={studio} preview={preview} />
                    </div>
                )}
                <div className="row">
                    {choice.profile === 'Soft' && (
                        <button autoFocus={panel === 'back'} onClick={() => show('region')}>Shape a region</button>
                    )}
                    <button disabled={!previous.length} onClick={() => studio.outline('undo')}>Undo choice</button>
                </div>
            </div>
        </aside>
    );
}

interface AngleComparisonProps extends OutlineProps {
    readonly adjustable: boolean;
    readonly open: () => void;
}

function AngleComparison({ studio, preview, adjustable, open }: AngleComparisonProps) {
    const selected = preview.options.find((option) => option.profile === preview.choice.profile)!;
    const option = selected.cutawayRow === undefined ? selected : { ...selected, cutawayRow: undefined };
    return (
        <div role="group" aria-label="Compare angles" className="outline-angles">
            <div>
                <ProfileThumbnail option={option} />
                <small>Front · Side</small>
            </div>
            {adjustable && <button onClick={() => studio.outline('round')}>Round depth</button>}
            {!!preview.regions.length && <button onClick={open}>Openings</button>}
        </div>
    );
}

function Profiles({ studio, preview }: OutlineProps) {
    return (
        <div className="outline-profiles">
            {preview.options.map((option) => (
                <button
                    key={option.profile}
                    aria-label={option.profile}
                    aria-pressed={preview.choice.profile === option.profile}
                    onClick={() => studio.outline({ profile: option.profile })}
                >
                    <ProfileThumbnail option={option} />
                    {option.profile}
                </button>
            ))}
        </div>
    );
}

function RegionMap({ studio, preview }: OutlineProps) {
    const { model, choice, regions, repair } = preview;
    const [selected, select] = useState<number>();
    const region = regions.find((r) => r.id === selected) ?? regions[0];
    const nested = regions.filter((r) => r.nested).length;
    const blocky = choice.profile === 'Blocky';
    return (
        <>
            {!!regions.length && (
                <small>
                    {blocky ? 'Choose Soft or Solid to fill a region.' : 'Tap a region to open or fill it.'}
                    {nested > 0 && ' ' + nested + ' nested inside.'}
                </small>
            )}
            <div className="outline-map">
                <svg
                    aria-label="Tap a region"
                    viewBox="0 0 64 64"
                    onClick={(event) => {
                        const box = event.currentTarget.getBoundingClientRect();
                        const column = Math.floor((event.clientX - box.left) * GRID_SIZE / box.width);
                        const row = Math.floor((event.clientY - box.top) * GRID_SIZE / box.height);
                        const hit = regions.find((r) => r.pixels.includes(row * GRID_SIZE + column));
                        if (hit) {
                            select(hit.id);
                            if (!blocky) {
                                studio.outline({ region: hit.id, fill: choice.open.includes(hit.id) });
                            }
                        }
                    }}
                >
                    <DrawingPixels drawing={model.sketch} />
                    {region && !blocky && (
                        <path
                            fill="#28adff"
                            fillOpacity=".35"
                            d={region.pixels.map((pixel) =>
                                'M' + pixel % GRID_SIZE + ' ' + Math.floor(pixel / GRID_SIZE) + 'h1v1h-1z'
                            ).join('')}
                        />
                    )}
                    {repair?.gaps.map((pixel) => (
                        <circle
                            key={pixel}
                            cx={pixel % GRID_SIZE + .5}
                            cy={Math.floor(pixel / GRID_SIZE) + .5}
                            r="1.8"
                            stroke="#fa4364"
                            strokeWidth=".7"
                            fill="none"
                        />
                    ))}
                </svg>
                {region && <RegionControls studio={studio} preview={preview} region={region.id} select={select} />}
            </div>
            {repair && <small>Circles mark the proposed joins. Your drawing stays unchanged.</small>}
        </>
    );
}

interface RegionProps extends OutlineProps {
    readonly region: number;
    readonly select: (id: number) => void;
}

function RegionControls({ studio, preview, region, select }: RegionProps) {
    const { choice, regions, model } = preview;
    const disabled = choice.profile === 'Blocky';
    const open = choice.open.includes(region);
    return (
        <div>
            <select aria-label="Region" value={region} onChange={(event) => select(Number(event.target.value))}>
                {regions.map(({ id, nested }, index) => (
                    <option key={id} value={id}>
                        {nested ? 'Nested' : 'Region'} {index + 1} ·{' '}
                        {disabled || choice.open.includes(id) ? 'Open' : 'Filled'}
                    </option>
                ))}
            </select>
            <div className="row">
                <button
                    disabled={disabled}
                    aria-pressed={!disabled && !open}
                    onClick={() => studio.outline({ region, fill: true })}
                >
                    Fill
                </button>
                <button
                    disabled={disabled}
                    aria-pressed={disabled || open}
                    onClick={() => studio.outline({ region, fill: false })}
                >
                    Keep open
                </button>
            </div>
            <label>
                <span style={{ backgroundColor: model.sketch.palette[choice.ink - 1].colour }} />
                <select
                    disabled={disabled}
                    aria-label="Fill colour"
                    value={choice.ink}
                    onChange={(event) => studio.outline({ ink: Number(event.target.value) })}
                >
                    {model.sketch.palette.map(({ material }, index) => (
                        <option key={index} value={index + 1}>
                            {colourNames[index % colourNames.length]} · {material}
                        </option>
                    ))}
                </select>
            </label>
        </div>
    );
}

interface ToyProps extends OutlineProps {
    readonly polish: NonNullable<OutlinePreview['polish']>;
}

function ToyChoices({ studio, preview, polish }: ToyProps) {
    const { choices, shape, after } = polish;
    const labels = polish.flatPaint
        ? { Sculpt: 'Tapered', Plush: 'Round', Blocky: 'My original' }
        : undefined;
    const before = after.sketch !== preview.model.sketch;
    return (
        <aside className="inspector workshop-panel outline-tools" aria-label="Polish preview">
            <div
                className="outline-profiles toy-choices"
                style={{ gridTemplateColumns: 'repeat(' + choices.length + ', minmax(0, 1fr))' }}
            >
                {choices.map(({ name, model }) => {
                    const base = model.sketch;
                    const label = labels && (name === 'Sculpt' || name === 'Plush' || name === 'Blocky')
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
            {!labels && (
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
