// The materials of the body, its heart light and the ground.
import { AdditiveBlending, Color, ShaderMaterial, Vector3 } from "three";
import { BREATH_AXIS_Z } from "./points";

const COOL = new Color("#a9cdff");
const WHITE = new Color("#ffeede");
const WARM = new Color("#ff9a5c");
/** Only living things have colour; the ground has none. */
const HEART = new Color("#ff3b30");

export function pointsMaterial() {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    // Light adds up, so neighbouring points melt into one soft surface.
    blending: AdditiveBlending,
    uniforms: {
      boneTexture: { value: null },
      chestM: { value: 0 },
      warmth: { value: 0 },
      light: { value: 1 },
      glow: { value: 0 },
      sizeM: { value: 0.036 },
      viewHeight: { value: 720 },
      heart: { value: new Vector3() },
      cool: { value: COOL },
      white: { value: WHITE },
      warm: { value: WARM },
      heartColour: { value: HEART },
    },
    vertexShader: /* glsl */ `
      uniform highp sampler2D boneTexture;
      uniform float chestM, sizeM, viewHeight, light, glow, warmth;
      uniform vec3 heart, cool, white, warm, heartColour;
      attribute vec4 skinIndex, skinWeight;
      attribute float breath;
      varying vec4 colour;
      mat4 bone(float i) {
        int at = int(i) * 4, wide = textureSize(boneTexture, 0).x;
        ivec2 p = ivec2(at % wide, at / wide);
        return mat4(texelFetch(boneTexture, p, 0), texelFetch(boneTexture, p + ivec2(1, 0), 0),
          texelFetch(boneTexture, p + ivec2(2, 0), 0), texelFetch(boneTexture, p + ivec2(3, 0), 0));
      }
      void main() {
        mat4 skin = bone(skinIndex.x) * skinWeight.x + bone(skinIndex.y) * skinWeight.y
          + bone(skinIndex.z) * skinWeight.z + bone(skinIndex.w) * skinWeight.w;
        vec3 outward = normalize(vec3(position.x, 0.0, position.z - (${BREATH_AXIS_Z.toFixed(3)})));
        // A few millimetres clear of the skin, so the hidden solid body does not cut the points.
        vec4 seen = modelViewMatrix * skin * vec4(position + normal * 0.004 + outward * breath * chestM, 1.0);
        vec3 n = normalize(mat3(modelViewMatrix) * mat3(skin) * normal);
        vec3 toEye = normalize(-seen.xyz);
        float facing = dot(n, toEye);
        float edge = pow(1.0 - clamp(facing, 0.0, 1.0), 2.0);
        float key = clamp(dot(n, normalize(vec3(-0.55, 0.65, 0.55))), 0.0, 1.0);
        float shade = 0.09 + 0.62 * key * key + 0.30 * edge;
        vec3 own = (warmth < 0.5 ? mix(cool, white, warmth * 2.0) : mix(white, warm, warmth * 2.0 - 1.0)) * shade * light;
        // The skin is folded around the eyes, where points crowd: dimmed, or the eyes would shine.
        vec3 eye = vec3(abs(position.x), position.yz) - vec3(0.031, 1.700, 0.070);
        own *= 1.0 - 0.8 * exp(-dot(eye, eye) / (2.0 * 0.016 * 0.016));
        // The heart lights the skin over it, fading over 7 cm.
        float near = exp(-dot(position - heart, position - heart) / (2.0 * 0.07 * 0.07));
        colour = vec4(own + heartColour * near * glow * 1.6, smoothstep(-0.05, 0.12, facing));
        gl_Position = projectionMatrix * seen;
        // Points are flat and face the viewer: judged 2 cm nearer, so the slanted skin does not cut them in half.
        vec4 nearer = projectionMatrix * (seen + vec4(toEye * 0.02, 0.0));
        gl_Position.z = nearer.z / nearer.w * gl_Position.w;
        gl_PointSize = sizeM * viewHeight * projectionMatrix[1][1] / (2.0 * gl_Position.w);
      }`,
    fragmentShader: /* glsl */ `
      varying vec4 colour;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        // A small bright middle in a wide faint haze.
        float soft = (0.55 * exp(-r * r * 22.0) + 0.30 * exp(-r * r * 4.0)) * (1.0 - smoothstep(0.8, 1.0, r));
        if (soft * colour.a < 0.01) discard;
        gl_FragColor = vec4(colour.rgb, soft * colour.a);
        #include <colorspace_fragment>
      }`,
  });
}

export function glowMaterial() {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: AdditiveBlending,
    uniforms: { glow: { value: 0 }, colour: { value: HEART } },
    // Always faces the viewer.
    vertexShader: /* glsl */ `
      varying vec2 at;
      void main() {
        at = position.xy;
        vec4 centre = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        gl_Position = projectionMatrix * (centre + vec4(position.xy * 0.11, 0.0, 0.0));
      }`,
    fragmentShader: /* glsl */ `
      uniform float glow;
      uniform vec3 colour;
      varying vec2 at;
      void main() {
        float r = dot(at, at);
        float core = exp(-r * 16.0), halo = exp(-r * 4.5) * (1.0 - smoothstep(0.7, 1.0, r));
        gl_FragColor = vec4(mix(colour, vec3(1.0, 0.75, 0.65), core * 0.6), (core * 0.75 + halo * 0.45) * glow);
        #include <colorspace_fragment>
      }`,
  });
}

/** A strip of ground with a line at every metre and a short mark at every quarter. */
export function groundMaterial() {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { movedM: { value: 0 }, light: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 at;
      void main() {
        vec4 p = modelMatrix * vec4(position, 1.0);
        at = p.xz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }`,
    fragmentShader: /* glsl */ `
      uniform float movedM, light;
      varying vec2 at;
      float line(float x, float every, float wide) {
        float off = abs(fract(x / every + 0.5) - 0.5) * every;
        float soft = fwidth(x);
        return 1.0 - smoothstep(wide, wide + soft * 1.5, off);
      }
      void main() {
        float z = at.y + movedM;
        float across = abs(at.x) / 0.45;
        float metre = line(z, 1.0, 0.007);
        float quarter = line(z, 0.25, 0.004) * smoothstep(0.86, 0.88, across);
        float rail = 1.0 - smoothstep(0.004, 0.004 + fwidth(at.x) * 1.5, abs(abs(at.x) - 0.45));
        float ends = 1.0 - smoothstep(0.9, 2.3, abs(at.y));
        float a = max(max(metre * 0.75, quarter * 0.4), rail * 0.25) * step(across, 1.02) * ends;
        gl_FragColor = vec4(vec3(0.85), a * mix(0.4, 1.0, light));
        #include <colorspace_fragment>
      }`,
  });
}
