import { useEffect, useState } from 'react';

import { Thumbnail } from '../rules/target-picker.tsx';
import type { Studio } from '../world/studio.ts';
import { pictureStory, storyIdeas, type StoryCards } from './picture-story.ts';
import { instantiate } from './templates.ts';
import './story-board.css';

interface Props {
    readonly studio: Studio;
    readonly close: () => void;
}

export function StoryBoard({ studio, close }: Props) {
    const { world, mode, busy, target } = studio.snapshot();
    const blank = !world.objects.length && !world.terrain && !world.game;
    const source = blank ? instantiate(world, 'Delivery') : world;
    const { objects } = source;
    const [theme, choose] = useState<StoryCards['theme']>('Delivery');
    const [ids, pick] = useState(() => [0, 1, 2].map((i) => objects[i]?.id ?? ''));
    const [order, arrange] = useState([0, 1, 2]);
    const roles = storyIdeas[theme];
    const selecting = target?.action.kind === 'Story' ? target.action.slot : undefined;
    useEffect(() => {
        if (selecting !== undefined && target?.candidate) {
            pick((current) => current.map((id, i) => i === selecting ? target.candidate : id));
            studio.pickTarget();
        }
    }, [studio, target, selecting]);
    useEffect(() => () => {
        if (studio.snapshot().target?.action.kind === 'Story') {
            studio.pickTarget();
        }
    }, [studio]);
    const story = pictureStory(source, { theme, ids, order });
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
    return (
        <section className="story-board" aria-label="Picture story">
            <div className="row">
                <strong>My story</strong>
                <button onClick={close}>Back to games</button>
            </div>
            {blank && <small>Try three sample drawings. Keep story adds them to this empty world.</small>}
            <label>
                Story idea<select value={theme} onChange={(e) => choose(e.target.value as StoryCards['theme'])}>
                    {Object.keys(storyIdeas).map((name) => <option key={name}>{name}</option>)}
                </select>
            </label>
            {selecting !== undefined && <button onClick={() => studio.pickTarget()}>Cancel pick</button>}
            {order.map((slot, index) => {
                const role = roles[slot];
                const current = objects.find((item) => item.id === ids[slot]);
                return (
                    <div className="story-card" key={slot}>
                        {blank && current
                            ? <Thumbnail item={current} fit />
                            : (
                                <button
                                    aria-label={'Pick ' + role + ' on map'}
                                    aria-pressed={slot === selecting}
                                    onClick={() => studio.pickTarget({ kind: 'Story', slot, target: '' })}
                                >
                                    {current ? <Thumbnail item={current} fit /> : '?'}
                                </button>
                            )}
                        <label>
                            {index + 1}. {role}
                            <select
                                aria-label={role}
                                value={current?.id ?? ''}
                                onChange={(e) => pick(ids.map((id, i) => i === slot ? e.target.value : id))}
                            >
                                <option value="">Choose drawing</option>
                                {objects.map((item, i) => (
                                    <option key={item.id} value={item.id}>{i + 1}. {item.name}</option>
                                ))}
                            </select>
                        </label>
                        <button aria-label={'Move ' + role + ' earlier'} disabled={!index} onClick={() => move(index)}>
                            ↑
                        </button>
                    </div>
                );
            })}
            {objects.length < 3 && <small>Place three drawings in Build to tell your story.</small>}
            {typeof story === 'string' && <small role="alert">{story}</small>}
            <button
                className="primary"
                disabled={selecting !== undefined || busy || typeof story === 'string'}
                onClick={() => typeof story !== 'string' && studio.testGame(story)}
            >
                Play my adventure
            </button>
            <button disabled={selecting !== undefined || busy || typeof story === 'string'} onClick={keep}>
                Keep story
            </button>
        </section>
    );
}
