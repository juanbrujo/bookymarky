/**
 * Northern lights behind the sign-in dialog, drawn with WebGL. Loaded only when the dialog appears.
 *
 * @module
 */
import { EASE_OUT } from "/ds/motion.js";
import { play } from "./motion.js";

/** Resolution of the canvas per CSS pixel: the shapes are soft, so there is no need for more. */
const MAX_SCALE = 1.25;
/** Starting point of the animation, in seconds. Chosen because the curtain is well spread there. */
const START_SECONDS = 24;

const VERTEX = `
attribute vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float time;

const vec3 EDGE = vec3(0.918, 1.0, 0.957);    // #EAFFF4, the burning lower border
const vec3 RAYS = vec3(0.294, 0.910, 0.627);  // #4BE8A0, the glow of the rays
const vec3 FRINGE = vec3(0.180, 0.431, 0.502); // #2E6E80, the top of the curtain and the horizon
const vec3 NIGHT = vec3(0.086, 0.133, 0.302); // #16224D, the sky

float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(float x) {
  float i = floor(x), f = fract(x);
  return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f));
}

// Height of the lower border. It folds as it drifts.
float border(float x, float t, float seed) {
  float bend = x + 0.22 * sin(x * 1.7 - t * 0.11 + seed);
  return 0.17 * sin(bend * 2.3 + t * 0.13 + seed * 2.0)
    + 0.075 * sin(bend * 4.9 - t * 0.17 + seed)
    + 0.05 * (noise(x * 2.0 + t * 0.09 + seed * 5.0) - 0.5);
}

vec3 curtain(vec2 p, float t, float seed, float level) {
  float above = p.y - level - border(p.x, t, seed);
  // Rays: vertical streaks of several widths that slide along the curtain.
  float along = p.x + above * 0.06;
  float rays = 0.5 * noise(along * 9.0 + t * 0.21 + seed) + 0.32 * noise(along * 31.0 - t * 0.34) + 0.18 * noise(along * 83.0 + t * 0.5);
  rays = smoothstep(0.22, 0.86, rays);
  float bright = mix(0.35, 1.0, noise(p.x * 1.9 - t * 0.1 + seed * 3.0));
  float reach = mix(0.10, 0.36, rays) * mix(0.7, 1.2, bright);
  float body = smoothstep(-0.075, 0.035, above) * exp(-max(above, 0.0) / reach);
  float burn = smoothstep(-0.05, 0.02, above) * exp(-max(above, 0.0) / 0.07);
  float height = clamp(above / 0.34, 0.0, 1.0);
  vec3 tone = mix(mix(RAYS, FRINGE, 0.35), FRINGE, smoothstep(0.0, 1.0, height));
  return bright * (tone * body * mix(0.35, 1.0, rays) + EDGE * burn * mix(0.12, 0.42, rays));
}

float stars(vec2 pixel, float t) {
  vec2 cell = floor(pixel / 26.0);
  float chance = hash2(cell);
  if (chance < 0.86) return 0.0;
  vec2 spot = (vec2(hash2(cell + 3.1), hash2(cell + 7.7)) * 0.8 + 0.1) * 26.0;
  float glow = smoothstep(1.3, 0.2, length(pixel - cell * 26.0 - spot));
  return glow * (0.25 + 0.5 * hash2(cell + 1.3)) * (0.75 + 0.25 * sin(t * 0.9 + chance * 90.0));
}

void main() {
  vec2 uv = gl_FragCoord.xy / size;
  // On a tall screen the curtain keeps at least this width, so it never looks like a single ray.
  float wide = max(size.x / size.y, 0.95);
  vec2 p = vec2((uv.x - 0.5) * wide, uv.y);
  vec3 color = NIGHT * mix(1.0, 0.72, smoothstep(0.25, 1.0, uv.y));
  color += FRINGE * 0.24 * exp(-uv.y * 5.5);
  vec3 light = curtain(p, time, 0.0, 0.40) + 0.38 * curtain(p * vec2(1.25, 1.0) + vec2(0.7, 0.0), time * 0.8, 4.2, 0.56);
  color += vec3(stars(gl_FragCoord.xy, time)) * (1.0 - clamp(light.g * 1.6, 0.0, 1.0));
  // Screen blending: bright areas add up without burning out.
  color = 1.0 - (1.0 - color) * (1.0 - clamp(light * 0.86, 0.0, 1.0));
  // A pinch of grain hides the banding of such dark gradients.
  color += (hash2(gl_FragCoord.xy + fract(time)) - 0.5) / 160.0;
  gl_FragColor = vec4(color, 1.0);
}`;

/**
 * Compiles the shaders and prepares the full-screen triangle.
 *
 * @param {WebGLRenderingContext} gl
 * @returns {WebGLProgram | null} The program in use, or null if this device cannot run it.
 */
function prepare(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ]) {
    const shader = gl.createShader(/** @type {number} */ (type));
    if (!shader) return null;
    gl.shaderSource(shader, /** @type {string} */ (source));
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(gl.getAttribLocation(program, "corner"), 2, gl.FLOAT, false, 0, 0);
  return program;
}

/**
 * Fills the window with the northern lights. Without WebGL, the night sky set in CSS remains.
 * With reduced motion it draws a single still frame, and a hidden tab draws nothing.
 *
 * @returns {() => Promise<void>} Fades it out and frees the graphics memory.
 */
export function showAurora() {
  const canvas = document.createElement("canvas");
  canvas.className = "aurora";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);

  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
  const program = gl && prepare(gl);
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const began = performance.now();
  let frame = 0;

  const draw = () => {
    cancelAnimationFrame(frame);
    if (!program || gl.isContextLost()) return;
    const scale = Math.min(devicePixelRatio, MAX_SCALE);
    const [width, height] = [Math.round(innerWidth * scale), Math.round(innerHeight * scale)];
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      gl.uniform2f(gl.getUniformLocation(program, "size"), width, height);
    }
    const seconds = still.matches ? 0 : (performance.now() - began) / 1000;
    gl.uniform1f(gl.getUniformLocation(program, "time"), START_SECONDS + seconds);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.dataset.drawn = "true";
    if (!still.matches && !document.hidden) frame = requestAnimationFrame(draw);
  };
  addEventListener("resize", draw);
  document.addEventListener("visibilitychange", draw);
  still.addEventListener("change", draw);
  draw();
  play(canvas, { opacity: [0, 1] }, { duration: 0.8, ease: EASE_OUT });

  return async () => {
    await play(canvas, { opacity: [1, 0] }, { duration: 0.4, ease: EASE_OUT });
    cancelAnimationFrame(frame);
    removeEventListener("resize", draw);
    document.removeEventListener("visibilitychange", draw);
    still.removeEventListener("change", draw);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    canvas.remove();
  };
}
