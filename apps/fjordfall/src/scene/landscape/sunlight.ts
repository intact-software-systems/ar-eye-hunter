import * as THREE from 'three';

const ground = new THREE.Color(0xbca2a0);
const moonlight = new THREE.Color(0xb9d6ff);
const sunlight = new THREE.Color(0xffe1b2);
const golden = new THREE.Color(0xff9955);
const brightness = [2.46, 2.76, 2.86, 3.05];

interface Lighting {
    readonly sun: THREE.DirectionalLight;
    readonly ambient: THREE.HemisphereLight;
}

export function setFixedSun(sun: THREE.DirectionalLight) {
    sun.position.set(40, 35, 25).add(sun.target.position);
}

export function setSunlight({ sun, ambient }: Lighting, day: number, level: number) {
    const twilight = 4 * day * (1 - day);
    sun.color.copy(moonlight).lerp(sunlight, day).lerp(golden, twilight);
    sun.intensity = .68 * (1 - day) + brightness[level] * day + .7 * twilight;
    ambient.color.setHex(0xddeaff);
    ambient.groundColor.setHex(0x9d9aba).lerp(ground, day);
    ambient.intensity = .82 + 1.11 * day;
}
