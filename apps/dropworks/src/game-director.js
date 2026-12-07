// The versioned board key travels in normal room snapshots. It describes only
// bounded game parameters. Every client reconstructs the same fixtures from it.
const scenes = ['orchard', 'belfry', 'beacon'];
const outcomes = { orchard: ['picked', 'missed'], belfry: ['rang', 'silent'], beacon: ['lit', 'dark'] };

export function directedLayout(key) {
    if (typeof key !== 'string') return null;
    const match = /^postcard1-(orchard|belfry|beacon)-([0-9]|1[01])$/.exec(key);
    if (!match) return null;
    const variant = Number(match[2]);
    return {
        scene: match[1],
        direction: variant % 2 === 0 ? 1 : -1,
        center: [6.8, 8, 9.2][Math.floor(variant / 2) % 3],
        lift: variant < 6 ? 0 : 0.7
    };
}

export function surpriseBoard(current, entropy, result = '') {
    const previous = directedLayout(current)?.scene;
    const choices = scenes.filter(scene => scene !== previous);
    const scene = choices[entropy % choices.length];
    const draw = Math.floor(entropy / choices.length);
    let variant = draw % 12;
    // After a solved postcard, offer the longer catch, wider bell gap or higher light.
    // After a miss, deal from the six gentler layouts of the new scene.
    const last = outcomes[previous];
    if (last && result === last[0]) variant = 6 + draw % 6;
    if (last && result === last[1]) variant = draw % 6;
    return 'postcard1-' + scene + '-' + variant;
}
