import { useState } from 'react';
import { Thumbnail } from '../rules/target-picker.tsx';
import { projectName, type FjordWorld } from '../world/fjord-world.ts';
import { validateWorld } from '../world/world-file.ts';
import { secretIslands, type SecretRoute } from './secret-islands.ts';

interface RouteBuilderProps {
    readonly worlds: readonly FjordWorld[];
    readonly createId: () => string;
    readonly open: (world: FjordWorld) => void;
    readonly locked: boolean;
}

export function RouteBuilder({ worlds, createId, open, locked }: RouteBuilderProps) {
    const [sign, choose] = useState('');
    const [via, visit] = useState<SecretRoute['via']>('Garden');
    const [issue, report] = useState('');
    const drawings = worlds.flatMap((world) => world.objects.map((item) => ({ item, world })));
    const source = drawings.find(({ item, world }) => JSON.stringify([world.id, item.id]) === sign);
    function build() {
        if (!source) {
            return;
        }
        const world = secretIslands(createId(), undefined, { sketch: source.item.sketch, via });
        const [problem] = validateWorld(world);
        if (problem) {
            report('Try a different sign. ' + problem);
            return;
        }
        open({ ...world, name: projectName('My secret route', worlds) });
    }
    return (
        <div className="world-choices island-builder">
            <strong>My secret route</strong>
            <p>
                Walk through your sign behind your right shoulder at the dock. Follow its copies north to the workshop
                and home.
            </p>
            <label>
                Sign drawing<select
                    value={sign}
                    onChange={(e) => {
                        choose(e.target.value);
                        report('');
                    }}
                >
                    <option value="">Choose a drawing</option>
                    {drawings.map(({ item, world }) => {
                        const key = JSON.stringify([world.id, item.id]);
                        return <option key={key} value={key}>{world.name} · {item.name}</option>;
                    })}
                </select>
            </label>
            {source && (
                <div className="row">
                    <Thumbnail fit item={source.item} />
                    <span>Only the painted shape travels.</span>
                </div>
            )}
            <label>
                First stop<select value={via} onChange={(e) => visit(e.target.value === 'Garden' ? 'Garden' : 'Pines')}>
                    <option value="Garden">Floating garden</option>
                    <option value="Pines">Pine island</option>
                </select>
            </label>
            <small>
                Makes a new Secret islands world. Use Worlds → Export to give this whole copy to someone you trust. Your
                other saves stay here.
            </small>
            {issue && <span role="alert">{issue}</span>}
            <button className="primary" disabled={!source || locked} onClick={build}>Make route</button>
        </div>
    );
}
