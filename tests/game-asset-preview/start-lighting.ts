import * as THREE from 'three';

export function startLighting(light: HTMLSelectElement, scene: THREE.Scene) {
    const key = new THREE.DirectionalLight(0xfff5d9, 3.4);
    const fill = new THREE.HemisphereLight(0xd9eeff, 0x8fa6bb, 2.25);
    const rim = new THREE.DirectionalLight(0x95dbff, 3.1);
    rim.position.set(-5, 3, -5);
    scene.add(key, fill, rim);
    const presets = [
        { label: 'Studio', position: [4, 7, 5], colour: 0xfff5d9, fill: 2.25, rim: 3.1 },
        { label: 'Dusk', position: [4, 1, 5], colour: 0xff9854, fill: .6, rim: 5 },
        { label: 'Side light', position: [-6, 2, 0], colour: 0xfff5d9, fill: 1, rim: 3.1 }
    ];
    for (const preset of presets) {
        light.add(new Option(preset.label));
    }
    function applyLighting() {
        const preset = presets[light.selectedIndex];
        key.position.fromArray(preset.position);
        key.color.setHex(preset.colour);
        fill.intensity = preset.fill;
        rim.intensity = preset.rim;
    }
    light.onchange = applyLighting;
    applyLighting();
}
