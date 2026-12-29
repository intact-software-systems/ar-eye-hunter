import { computePrecipitation } from '../../scene/landscape/daylight.ts';
import type { Terrain } from '../landscapes.ts';

interface WeatherPreviewProps {
    readonly weather: Terrain['weather'];
    readonly seconds: number;
    readonly night: boolean;
}

export function WeatherPreview({ weather, seconds, night }: WeatherPreviewProps) {
    if (weather === 'Falling stars' && night) {
        return <div className="star-trails" role="img" aria-label="Falling stars preview" />;
    }
    const precipitation = computePrecipitation(weather, seconds);
    return precipitation === 'Clear'
        ? null
        : <div className={'weather ' + precipitation} role="img" aria-label={weather + ' preview'} />;
}
