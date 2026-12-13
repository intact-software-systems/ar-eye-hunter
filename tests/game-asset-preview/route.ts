import { Engine } from '@babylonjs/core/Engines/engine.js';

import { modelQualityChoices } from '../../packages/game-assets/model-quality.ts';

import { circuitSeconds } from './route-crowd.ts';
import { catalog } from './studio-catalog.ts';
import type { StudioLayout } from './vite.config.ts';
import { WorldRoute } from './world-route.ts';

const actors = document.querySelector<HTMLSelectElement>('#actors')!;
const quality = document.querySelector<HTMLSelectElement>('#quality')!;
const play = document.querySelector<HTMLButtonElement>('#play')!;
const scrub = document.querySelector<HTMLInputElement>('#scrub')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const canvas = document.querySelector('canvas')!;
const engine = new Engine(canvas, true);
const resize = new ResizeObserver(() => engine.resize());
resize.observe(canvas);

const files = Object.fromEntries(catalog.flatMap((entry) =>
    'levels' in entry
        ? [[entry.id, entry.levels.map((level) => ({ ...level, file: entry.game + '/' + level.file }))]]
        : []
));
const layouts = catalog.filter((entry): entry is StudioLayout => 'placements' in entry);
const arena = layouts.find((entry) => entry.id === 'arena-lanes');
const vault = layouts.find((entry) => entry.id === 'vault-bay');

let playing = true;
let time = 0;
let route: WorldRoute | undefined;
quality.replaceChildren(...modelQualityChoices.map((choice) => new Option(choice)));
quality.onchange = () => route?.models.setQuality(modelQualityChoices[quality.selectedIndex]);
actors.onchange = restart;
play.onclick = () => {
    route?.models.resetFrameHistory();
    playing = !playing;
    play.textContent = playing ? 'Pause' : 'Play';
};
scrub.max = String(circuitSeconds - Number(scrub.step));
scrub.oninput = () => {
    if (playing) {
        play.click();
    }
    time = scrub.valueAsNumber;
};

function restart(): void {
    engine.stopRenderLoop();
    route?.scene.dispose();
    if (!arena || !vault || !files['rallar-explorer']) {
        status.value = 'Select Arena lanes, Vault bay and the Explorer to run this route.';
        return;
    }
    const current = new WorldRoute(engine, {
        actors: Number(actors.value),
        arena,
        vault,
        files,
        quality: modelQualityChoices[quality.selectedIndex],
        baseUrl: './',
        fetch,
        requestRedraw: () => {} // The route also draws paused frames while assets arrive.
    });
    route = current;
    engine.runRenderLoop(() => {
        const frameMs = engine.getDeltaTime();
        const delta = playing ? Math.min(.1, frameMs / 1000) : 0;
        if (playing && quality.value === 'auto') {
            current.models.observeFrame(frameMs);
        }
        if (playing) {
            time += delta;
            scrub.valueAsNumber = time % circuitSeconds;
        }
        current.advance(time, delta);
        current.scene.render();
        showReadings(current);
    });
}

function showReadings(world: WorldRoute): void {
    const { sources, placements, failures, quality } = world.models.diagnostics();
    const visible = placements.filter((item) => item.visible && item.id === 'rallar-explorer').length;
    const readings = {
        areas: world.areas.activeIds.join(' · ') || '—',
        'actors-visible': visible + ' of ' + world.crowd.count,
        tier: quality,
        pending: sources.pending,
        sources: sources.retained,
        evictions: sources.evictions,
        memory: (sources.estimatedBytes / 1048576).toFixed(2) + ' MiB',
        time: 'Lap ' + (1 + Math.floor(time / circuitSeconds)) + ' · ' + (time % circuitSeconds).toFixed(2) + ' s',
        status: failures[0] ?? (sources.pending ? 'Loading…' : 'Ready')
    };
    for (const [id, value] of Object.entries(readings)) {
        const element = document.getElementById(id)!;
        if (element.textContent !== String(value)) {
            element.textContent = String(value);
        }
    }
}

restart();
document.querySelector('main')!.inert = false;
window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
        resize.disconnect();
        engine.dispose();
    }
});
