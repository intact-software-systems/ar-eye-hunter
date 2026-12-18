import * as THREE from 'three';

import { ExplorerModel } from '../explorer/explorer-model.ts';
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
    if (
        !stage.lastPlay || !stage.terrain || depth || stage.nearResident ||
        (stage.playFocus && stage.playFocus !== companion?.item.id)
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
        flowers: stage.meadow.flowers,
        companion,
        level,
        reduced
    });
}
export function drawWeather(stage: SceneStage, { center, seconds, level, reduced, depth }: WeatherView) {
    for (const plant of stage.garden) {
        plant.draw(stage.daylight.precipitation, seconds, reduced);
    }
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
            walker: resolveWalkerFeet(stage.lastPlay, stage.walker),
            companion: stage.greeting ? stage.objects.get(stage.greeting.id) : undefined
        },
        stage.objects.values()
    );
}
