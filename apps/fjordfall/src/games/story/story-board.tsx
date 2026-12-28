import {
    useEffect,
    useMemo,
    useState
} from 'react';

import { Thumbnail } from '../../rules/target-picker.tsx';
import type { Studio } from '../../world/studio.ts';
import {
    pictureStory,
    readStory,
    rehearseFrom,
    storyIdeas,
    type StoryCards
} from './picture-story.ts';
import { storyStarter } from './story-starter.ts';

import './story-board.css';

interface Props {
    readonly studio: Studio;
    readonly close: () => void;
}

function useStoryDraft({ studio, close }: Props) {
    const { world, mode, busy, target } = studio.snapshot();
    const blank = !world.objects.length && !world.terrain && !world.game;
    const [saved] = useState(() => readStory(world));
    const [theme, choose] = useState<StoryCards['theme']>(saved?.theme ?? 'Delivery');
    const [anyRoute, allow] = useState(!!saved?.anyRoute);
    const source = useMemo(() => blank ? storyStarter(world, theme) : world, [blank, world, theme]);
    const { objects } = source;
    const [chosen, pick] = useState<readonly string[] | undefined>(saved?.ids);
    const cast = blank ? objects.filter((item) => item.id !== 'ride') : objects;
    const ids = chosen ?? [0, 1, 2].map((i) => cast[i]?.id ?? '');
    const [order, arrange] = useState(saved?.order ?? [0, 1, 2]);
    const roles = storyIdeas[theme];
    const selecting = target?.action.kind === 'Story' ? target.action.slot : undefined;
    useEffect(() => {
        if (selecting !== undefined && target?.candidate) {
            pick(ids.with(selecting, target.candidate));
            studio.pickTarget();
        }
    }, [studio, target, selecting]);
    useEffect(() => () => {
        if (studio.snapshot().target?.action.kind === 'Story') {
            studio.pickTarget();
        }
    }, [studio]);
    const [start, practise] = useState(1);
    const story = pictureStory(source, { theme, ids, order, anyRoute });
    const disabled = selecting !== undefined || busy || typeof story === 'string';
    function move(index: number) {
        const next = order.slice();
        [next[index - 1], next[index]] = [next[index], next[index - 1]];
        arrange(next);
    }
    function keep() {
        if (typeof story === 'string' || studio.room || mode !== 'Build') {
            return;
        }
        if (world.game && !window.confirm('Replace this game’s objectives? Your drawings stay.')) {
            return;
        }
        if (studio.commit(story)) {
            close();
        }
    }
    return {
        idea: { close, blank, theme, allow, choose, anyRoute },
        cast: { selecting, studio, roles, objects, ids, order, move, pick, arrange },
        rehearsal: { practise, story, disabled, keep, start }
    };
}

export function StoryBoard(props: Props) {
    const model = useStoryDraft(props);
    const { idea: { close, blank } } = model;
    return (
        <section className="story-board" aria-label="Picture story">
            <div className="row">
                <strong>My story</strong>
                <button onClick={close}>Back to games</button>
            </div>
            {blank && <small>Try three sample drawings. Keep story adds them to this empty world.</small>}
            <StoryTheme {...model} />

            <StoryCast {...model} />

            <Rehearsal {...model} />
        </section>
    );
}
function StoryTheme(
    { idea: { blank, theme, allow, choose, anyRoute }, cast: { pick, arrange }, rehearsal: { practise } }: ReturnType<
        typeof useStoryDraft
    >
) {
    return (
        <>
            <label>
                Story idea<select
                    value={theme}
                    onChange={(e) => {
                        if (blank) {
                            pick(undefined);
                        }
                        arrange([0, 1, 2]);
                        allow(false);
                        choose(e.target.value as StoryCards['theme']);
                    }}
                >
                    {Object.keys(storyIdeas).map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            {theme === 'Delivery' && (
                <label>
                    <input
                        type="checkbox"
                        checked={anyRoute}
                        aria-label="Any route"
                        onChange={(e) => {
                            practise(1);
                            allow(e.target.checked);
                            arrange([0, 1, 2]);
                        }}
                    />Any route · skip the helper and deliver the parcel
                </label>
            )}
        </>
    );
}

function StoryCast(
    { idea: { theme, anyRoute, blank }, cast: { selecting, studio, order, roles, objects, ids, pick, move } }:
        ReturnType<typeof useStoryDraft>
) {
    return (
        <>
            {selecting !== undefined && <button onClick={() => studio.pickTarget()}>Cancel pick</button>}
            {order.filter((slot) => !(theme === 'Delivery' && anyRoute && slot === 0)).map((slot, index) => {
                const role = roles[slot];
                const current = objects.find((item) => item.id === ids[slot]);
                const thumbnail = current ? <Thumbnail item={current} fit /> : '?';
                return (
                    <div className="story-card" key={slot}>
                        {blank && current
                            ? thumbnail
                            : (
                                <button
                                    aria-label={'Pick ' + role + ' on map'}
                                    aria-pressed={slot === selecting}
                                    onClick={() => studio.pickTarget({ kind: 'Story', slot, target: '' })}
                                >
                                    {thumbnail}
                                </button>
                            )}
                        <label>
                            {index + 1}. {role}
                            <select
                                aria-label={role}
                                value={current?.id ?? ''}
                                onChange={(e) => pick(ids.with(slot, e.target.value))}
                            >
                                <option value="">Choose drawing</option>
                                {objects.map((item, i) => (
                                    <option key={item.id} value={item.id}>{i + 1}. {item.name}</option>
                                ))}
                            </select>
                        </label>
                        <button
                            aria-label={'Move ' + role + ' earlier'}
                            disabled={!index}
                            onClick={() => move(order.indexOf(slot))}
                        >
                            ↑
                        </button>
                    </div>
                );
            })}
        </>
    );
}

function Rehearsal(
    { idea: { anyRoute }, cast: { studio, objects }, rehearsal: { practise, story, disabled, keep, start } }:
        ReturnType<typeof useStoryDraft>
) {
    return (
        <>
            {objects.length < (anyRoute ? 2 : 3) && <small>Place enough drawings in Build to tell your story.</small>}
            {typeof story === 'string' && <small role="alert">{story}</small>}
            <button
                className="primary"
                disabled={disabled}
                onClick={() => typeof story !== 'string' && studio.testGame(story)}
            >
                Play my adventure
            </button>
            <button disabled={disabled} onClick={keep}>
                Keep story
            </button>
            {typeof story !== 'string' && story.game && (
                <>
                    <label>
                        Practise from<select value={start} onChange={(e) => practise(Number(e.target.value))}>
                            {story.game.objectives.map((step, index) => (
                                <option key={step.object} value={index}>
                                    {index + 1}. {objects.find((o) => o.id === step.object)?.name}
                                </option>
                            ))}
                        </select>
                    </label>
                    <small>Start at spawn. Skip earlier goals except a required pickup.</small>
                    <button
                        disabled={disabled}
                        onClick={() => studio.testGame(rehearseFrom(story, start))}
                    >
                        Practise scene
                    </button>
                </>
            )}
        </>
    );
}
