import { useEffect, useState } from 'react';

import type { Studio } from '../../world/studio.ts';
import { turnLimit } from '../follow-turns.ts';
import { MechanismTools } from '../mechanism-tools.tsx';
import type { ObjectPart } from '../part-selection.ts';
import { TransportTools } from '../transport/transport-tools.tsx';
import {
    computeClipTime,
    createClip,
    interpolatePose,
    presets,
    restPose,
    type AnimationClip,
    type AnimationKey,
    type PartPose,
    type Triple
} from './animation.ts';

interface TimelineFocus {
    readonly studio: Studio;
    readonly part: ObjectPart;
    readonly save: (part: ObjectPart) => boolean;
}
interface ClipFocus extends TimelineFocus {
    readonly clip: AnimationClip;
}
interface KeyFocus extends ClipFocus {
    readonly time: number;
}
interface VectorField {
    readonly value: Triple;
    readonly limit: number;
    readonly name: string;
    readonly change: (value: Triple) => void;
}

export function Timeline(focus: TimelineFocus) {
    const { part, save } = focus;
    if (part.ability === 'Follow turns') {
        return <FollowSettings {...focus} />;
    }
    function preset(name: typeof presets[number]) {
        const clip = createClip(name, part.axis, part.travel);
        save({ ...part, clip, ability: !part.clip && part.ability === 'Manual' ? 'Automatic' : part.ability });
    }
    return (
        <>
            <h3>Animation</h3>
            <MechanismTools part={part} save={save} />
            <TransportTools key={part.id} part={part} save={save} />
            <small>{part.clip ? 'Replace this clip with a preset.' : 'Choose a motion to start recording.'}</small>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 4 }}>
                {presets.map((name) => (
                    <button
                        className="motion-choice"
                        key={name}
                        aria-pressed={part.clip?.name === name}
                        onClick={() => preset(name)}
                    >
                        <span aria-hidden="true" className={'motion-sample ' + name} />
                        {name}
                    </button>
                ))}
            </div>
            {part.clip && <Playback {...focus} clip={part.clip} key={part.clip.name} />}
        </>
    );
}

export function displayPose(studio: Studio, part: ObjectPart, pose?: PartPose) {
    const tool = studio.snapshot().partTool;
    if (tool?.part === part.id) {
        studio.partTool({ ...tool, pose });
    }
}
function usePlayback({ part, clip, studio }: Omit<ClipFocus, 'save'>) {
    const [playing, play] = useState(false);
    const [time, seek] = useState(0);
    useEffect(() => {
        play(false);
        seek(0);
    }, [clip]);
    useEffect(() => {
        if (!playing) {
            return;
        }
        const start = performance.now();
        let frame = 0;
        function advance(now: number) {
            const elapsed = Math.max(0, now - start) / 1000;
            const position = computeClipTime(clip, elapsed);
            seek(position);
            displayPose(studio, part, interpolatePose(clip, position));
            if (!clip.loop && elapsed * clip.speed >= clip.duration * clip.repeat) {
                play(false);
            }
            else {
                frame = requestAnimationFrame(advance);
            }
        }
        frame = requestAnimationFrame(advance);
        return () => cancelAnimationFrame(frame);
    }, [studio, part, clip, playing]);
    return { playing, play, time, seek };
}
export function RecordingPreview(focus: Omit<ClipFocus, 'save'>) {
    const { playing, play } = usePlayback(focus);
    return <button onClick={() => play(!playing)}>{playing ? 'Stop replay' : 'Replay recording'}</button>;
}

function Playback(focus: ClipFocus) {
    const { clip, part, studio } = focus;
    const { playing, play, time, seek } = usePlayback(focus);
    function scrub(position: number) {
        play(false);
        seek(position);
        displayPose(studio, part, interpolatePose(clip, position));
    }
    return (
        <>
            <button
                onClick={() => {
                    displayPose(studio, part);
                    seek(0);
                    play(!playing);
                }}
            >
                {playing ? 'Stop preview' : 'Preview clip'}
            </button>
            <label>
                Time · {time.toFixed(2)} s<input
                    type="range"
                    min={0}
                    max={clip.duration}
                    step="0.01"
                    value={time}
                    onChange={(event) => scrub(event.target.valueAsNumber)}
                />
            </label>
            <div className="row" style={{ overflowX: 'auto' }}>
                {clip.keys.map((key) => (
                    <button
                        key={key.time}
                        aria-pressed={key.time === time}
                        onClick={() => scrub(key.time)}
                    >
                        {key.time.toFixed(2)}s
                    </button>
                ))}
            </div>
            {!clip.transport && !playing && <KeyEditor {...focus} key={time} time={time} />}
            <ClipSettings {...focus} />
        </>
    );
}

function KeyEditor({ studio, part, time, clip, save }: KeyFocus) {
    const [pose, setPose] = useState(() => interpolatePose(clip, time));
    useEffect(() => setPose(interpolatePose(clip, time)), [clip, time]);
    const other = clip.keys.filter((key) => key.time !== time);
    const existing = other.length !== clip.keys.length;
    function preview(change: Partial<PartPose>) {
        const next = { ...pose, ...change };
        setPose(next);
        displayPose(studio, part, next);
    }
    function record() {
        const key: AnimationKey = { ...pose, time };
        const keys = [...other, key].sort((a, b) => a.time - b.time);
        save({ ...part, clip: { ...clip, keys } });
    }
    return (
        <fieldset>
            <legend>Pose at {time.toFixed(2)} s</legend>
            <VectorInputs
                name="Move"
                limit={64}
                value={pose.translation}
                change={(translation) => preview({ translation })}
            />
            <VectorInputs name="Turn" limit={3600} value={pose.rotation} change={(rotation) => preview({ rotation })} />
            <label>
                Scale<input
                    type="number"
                    min={0.1}
                    max={5}
                    step={0.1}
                    value={pose.scale}
                    onChange={(event) => preview({ scale: Number(event.target.value) })}
                />
            </label>
            <button disabled={other.length >= 64} className="primary" onClick={record}>
                {existing ? 'Update key' : 'Record key'}
            </button>
            {existing && (
                <button
                    disabled={!other.length}
                    onClick={() => save({ ...part, clip: { ...clip, keys: other } })}
                >
                    Remove key
                </button>
            )}
            <button
                onClick={() => {
                    setPose(restPose);
                    displayPose(studio, part);
                }}
            >
                Rest pose
            </button>
        </fieldset>
    );
}
function VectorInputs({ name, limit, value, change }: VectorField) {
    return (
        <>
            <small>{name} · {name === 'Move' ? 'blocks' : 'degrees'}</small>
            <div className="row">
                {value.map((number, index) => (
                    <label key={index} style={{ flexDirection: 'column', minWidth: 0 }}>
                        {'XYZ'[index]}
                        <input
                            aria-label={name + ' ' + 'XYZ'[index]}
                            type="number"
                            min={-limit}
                            max={limit}
                            step="any"
                            value={number}
                            onChange={(event) => {
                                const next: [number, number, number] = [...value];
                                next[index] = Number(event.target.value);
                                change(next);
                            }}
                        />
                    </label>
                ))}
            </div>
        </>
    );
}
function ClipSettings({ part, clip, save }: ClipFocus) {
    function change(patch: Partial<AnimationClip>) {
        save({ ...part, clip: { ...clip, ...patch } });
    }
    function resize(duration: number) {
        if (duration < 0.1 || duration > 60) {
            return;
        }
        const keys = clip.keys.map((key) => ({ ...key, time: key.time / clip.duration * duration }));
        change({ keys, duration });
    }
    function remove() {
        const { clip: removed, ...rest } = part;
        save({ ...rest, ability: part.ability === 'Light up' ? 'Light up' : 'Manual' });
    }
    if (clip.transport) {
        return (
            <>
                <small>
                    {clip.name} · {clip.transport.distance} {clip.transport.kind === 'Conveyor' ? 'blocks/s' : 'blocks'}
                    {' '}
                    along {clip.transport.axis.toUpperCase()}. Refit to change the motion.
                </small>
                <button onClick={remove}>Remove clip</button>
            </>
        );
    }
    return (
        <fieldset>
            <legend>Playback</legend>
            <label>
                Duration (s)<input
                    type="number"
                    min={0.1}
                    max={60}
                    step={0.1}
                    value={clip.duration}
                    onChange={(event) => resize(event.target.valueAsNumber)}
                />
            </label>
            <label>
                Speed<input
                    type="number"
                    min={0.1}
                    max={8}
                    step={0.1}
                    value={clip.speed}
                    onChange={(event) => change({ speed: event.target.valueAsNumber })}
                />
            </label>
            <ClipRepeat clip={clip} change={change} />
            <button onClick={remove}>Remove clip</button>
        </fieldset>
    );
}

function FollowSettings({ part, save }: TimelineFocus) {
    return (
        <>
            <small>
                Follows turns up to {turnLimit}° in solo play. Pick a pivot where the part joins the body.
            </small>
            <label>
                Spring stiffness
                <select
                    disabled={part.locked}
                    value={part.stiffness ?? 'Trail'}
                    onChange={(event) => {
                        const { stiffness, ...joint } = part;
                        const next = event.target.value;
                        save(next === 'Soft' || next === 'Firm' ? { ...joint, stiffness: next } : joint);
                    }}
                >
                    <option>Trail</option>
                    <option>Soft</option>
                    <option>Firm</option>
                </select>
            </label>
            <small>
                Try Soft for floppy ears or a scarf, Firm for an antenna. Stop following to keep it still.
            </small>
            <button
                disabled={part.locked}
                onClick={() => {
                    const { stiffness, ...joint } = part;
                    save({ ...joint, ability: 'Manual' });
                }}
            >
                Stop following
            </button>
        </>
    );
}
interface RepeatProps {
    readonly clip: AnimationClip;
    readonly change: (patch: Partial<AnimationClip>) => void;
}
function ClipRepeat({ clip, change }: RepeatProps) {
    return (
        <>
            <label>
                Loop<input type="checkbox" checked={clip.loop} onChange={() => change({ loop: !clip.loop })} />
            </label>
            <label>
                Reverse<input
                    type="checkbox"
                    checked={clip.reverse}
                    onChange={() => change({ reverse: !clip.reverse })}
                />
            </label>
            <label>
                Repeat<input
                    type="number"
                    disabled={clip.loop}
                    min={1}
                    max={100}
                    value={clip.repeat}
                    onChange={(event) => change({ repeat: event.target.valueAsNumber })}
                />
            </label>
        </>
    );
}
