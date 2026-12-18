import * as THREE from 'three';

import { gardenInRain, irrigatedGarden, rainBloom } from '../../games/rain-garden.ts';
import { ExplorerModel } from '../explorer/explorer-model.ts';
import { RainPath } from '../landscape/rain-path.ts';
import { resolveWalkerFeet } from '../landscape/weather-surfaces/snow-tracks.ts';

import type { SceneStage } from './scene-stage.ts';
interface WeatherView {
    readonly center: THREE.Vector3;
    readonly seconds: number;
    readonly level: number;
    readonly reduced: boolean;
    readonly depth: number;
}

export function drawWildlife(stage: SceneStage, { depth, level, reduced }: WeatherView) {
    const companion = stage.greeting ? stage.objects.get(stage.greeting.id) : undefined;
    const garden = stage.rainPath?.visible ? stage.rainPath : undefined;
    const focus = stage.playFocus && stage.objects.get(stage.playFocus)?.item;
    const tending = garden && focus && (focus.id === rainBloom.id || focus.worldEffect === 'Rain');
    if (
        !stage.lastPlay || !stage.terrain || depth || stage.nearResident ||
        (stage.playFocus && stage.playFocus !== companion?.item.id && !tending)
    ) {
        stage.wildlife.reset();
        return;
    }
    if (!stage.wildlifeEnabled) {
        stage.wildlife.root.visible = false;
        return;
    }
    stage.wildlife.draw({
        frame: stage.lastPlay,
        terrain: stage.terrain,
        night: stage.daylight.night,
        gardenRain: garden?.crown.visible,
        flowers: stage.meadow.flowers,
        companion,
        level,
        reduced
    });
}
export function drawWeather(stage: SceneStage, { center, seconds, level, reduced, depth }: WeatherView) {
    drawRainPath(stage);
    for (const plant of stage.garden) {
        plant.draw(stage.daylight.precipitation, seconds, reduced);
    }
    const walker = resolveWalkerFeet(stage.lastPlay, stage.walker);
    stage.meadow.step(walker, stage.playing && !depth && !reduced ? stage.lastPlay?.tick : undefined);
    stage.weather.draw(
        stage.playing && !depth ? stage.terrain : undefined,
        {
            center,
            seconds,
            level,
            reduced,
            sky: stage.daylight.sky,
            tick: stage.lastPlay?.tick ?? 0,
            weather: stage.daylight.precipitation,
            explorer: stage.avatars.children.find((avatar) => avatar instanceof ExplorerModel)?.position,
            walker,
            companion: stage.greeting ? stage.objects.get(stage.greeting.id) : undefined
        },
        stage.objects.values()
    );
}

function drawRainPath(stage: SceneStage) {
    const lily = stage.playing && stage.objects.get(rainBloom.id)?.root;
    if (
        !stage.lastPlay || !lily || !lily.visible || lily.position.x !== rainBloom.x || lily.position.z !== rainBloom.z
    ) {
        if (stage.rainPath) {
            stage.rainPath.visible = false;
        }
        return;
    }
    if (!stage.rainPath) {
        stage.rainPath = new RainPath();
        stage.scene.add(stage.rainPath);
    }
    stage.rainPath.visible = true;
    stage.rainPath.show(
        (!!stage.terrain && irrigatedGarden(stage.terrain)) ||
            gardenInRain(stage.lastPlay, stage.daylight.precipitation)
    );
}
