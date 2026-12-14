import type { MeshLambertMaterial } from 'three';

// Use the same sun and view-space normals as the voxel lighting. Reflect a
// stylised sky and ground so the effect works offline without a cube capture.
const lightResponse = `
if (vPaintFinish.x >= 0.0) {
    // The placement ghost uses a uniform opacity so invisible paints can be positioned.
    diffuseColor.a = opacity < 1.0 ? opacity : vPaintFinish.x;
    if (diffuseColor.a <= 0.0) discard;
    vec3 ray = reflect(-geometryViewDir, normal);
    float gloss = vPaintFinish.y;
    float edge = pow(1.0 - saturate(dot(geometryViewDir, normal)), 3.0);
    float sky = inverseTransformDirection(ray, viewMatrix).y;
    vec3 horizon = vec3(0.74, 0.87, 0.98);
    vec3 environment = mix(vec3(0.035, 0.095, 0.095), horizon, smoothstep(-0.35, 0.04, sky));
    environment = mix(environment, vec3(0.12, 0.38, 0.72), smoothstep(0.04, 0.85, sky));
    outgoingLight = mix(outgoingLight, environment, vPaintFinish.z * 0.86);
    outgoingLight += gloss * (0.035 + 0.35 * edge);
    #if NUM_DIR_LIGHTS > 0
        float alignment = saturate(dot(ray, directionalLights[0].direction));
        outgoingLight += directionalLights[0].color * gloss * pow(alignment, mix(6.0, 68.0, gloss));
    #endif
}
#include <opaque_fragment>
`;

export function shadePaint(material: MeshLambertMaterial) {
    material.onBeforeCompile = (shader) => {
        shader.vertexShader = 'attribute vec3 paintFinish; varying vec3 vPaintFinish;\n' +
            shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvPaintFinish = paintFinish;');
        shader.fragmentShader = 'varying vec3 vPaintFinish;\n' +
            shader.fragmentShader.replace('#include <opaque_fragment>', lightResponse);
    };
}
