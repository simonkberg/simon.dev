import { COLOR, drawAtlas, RAMP, rgb } from "./glyphs";
import type { Grid } from "./Grid";
import { scenes } from "./scenes";
import { BLUR, MONITOR, PERSIST, PRELUDE, TEXT, VERTEX } from "./shaders";

const CELL = { width: 16, height: 32 };
const BLOOM_SCALE = 4;
/** How much light is left after a sixtieth of a second. */
const PERSISTENCE = 0.72;
const LONGEST_FADE = 3;

type Pair = readonly [number, number];
type Value = number | Pair | WebGLTexture;
type Uniforms = Record<string, Value>;

interface Program {
  program: WebGLProgram;
  locations: Map<string, WebGLUniformLocation>;
}

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

interface Targets {
  cells: WebGLTexture;
  scene: Target;
  text: Target;
  light: [Target, Target];
  bloom: [Target, Target];
}

/** One number per pixel, 0 to 255, for the scenes to read by name. */
export interface DataTexture {
  width: number;
  height: number;
  values: ArrayLike<number>;
}

export type Scene =
  | {
      name: "cat";
      uniforms: {
        center: Pair;
        zoom: number;
        talking: number;
        blink: number;
        hearts: number;
        dizzy: number;
      };
    }
  | { name: "terrain"; uniforms: { day: number; rise: number } }
  | { name: "tunnel"; uniforms: { position: number } };

export interface Shot {
  grid: Grid;
  scene: Scene | undefined;
  sceneBrightness: number;
  /** Seconds since the monitor was switched on. */
  clock: number;
  /** The clock that things move by, which stands still for reduced motion. */
  motion: number;
  /** -1 to 1 each way, as the pointer moves. */
  tilt: readonly [number, number];
  glitch: number;
  /** 0 is switched off, 1 is fully on. */
  power: number;
}

/** Draws a character grid and the scene behind it, as if on an old monitor. */
export class Renderer {
  readonly #gl: WebGL2RenderingContext;
  readonly #atlas: WebGLTexture;
  readonly #data: Record<string, WebGLTexture> = {};
  readonly #scenes: Record<keyof typeof scenes, Program>;
  readonly #text: Program;
  readonly #persist: Program;
  readonly #blur: Program;
  readonly #monitor: Program;
  #columns = 0;
  #rows = 0;
  #targets: Targets | undefined;
  #lastClock = 0;

  constructor(
    canvas: HTMLCanvasElement,
    fontFamily: string,
    data: Record<string, DataTexture>,
  ) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      powerPreference: "high-performance",
    });
    if (!gl) throw new Error("WebGL 2 is not available");
    this.#gl = gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    // One triangle that covers the screen.
    const corners = new Float32Array([-1, -1, 3, -1, -1, 3]);
    gl.bufferData(gl.ARRAY_BUFFER, corners, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // All of them start before any is waited for, so the driver can compile them side by side.
    const linking = {
      cat: this.#link(scenes.cat),
      terrain: this.#link(scenes.terrain),
      tunnel: this.#link(scenes.tunnel),
      text: this.#link(TEXT),
      persist: this.#link(PERSIST),
      blur: this.#link(BLUR),
      monitor: this.#link(MONITOR),
    };
    this.#scenes = {
      cat: this.#inspect(linking.cat),
      terrain: this.#inspect(linking.terrain),
      tunnel: this.#inspect(linking.tunnel),
    };
    this.#text = this.#inspect(linking.text);
    this.#persist = this.#inspect(linking.persist);
    this.#blur = this.#inspect(linking.blur);
    this.#monitor = this.#inspect(linking.monitor);

    const atlas = drawAtlas(fontFamily);
    this.#atlas = this.#texture(atlas.width, atlas.height, null, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);

    for (const [name, { width, height, values }] of Object.entries(data)) {
      const bytes = new Uint8Array(width * height * 4);
      for (let index = 0; index < values.length; index++) {
        bytes[index * 4] = values[index] ?? 0;
      }
      this.#data[name] = this.#texture(width, height, bytes, gl.LINEAR);
    }

    gl.useProgram(this.#text.program);
    const palette = Object.values(COLOR).flatMap(rgb);
    gl.uniform3fv(this.#location(this.#text, "palette"), palette);
    gl.uniform1iv(this.#location(this.#text, "ramp"), RAMP);
  }

  #resize(grid: Grid) {
    const gl = this.#gl;
    if (this.#targets) this.#release(this.#targets);
    const width = grid.columns * CELL.width;
    const height = grid.rows * CELL.height;
    const bloomWidth = Math.floor(width / BLOOM_SCALE);
    const bloomHeight = Math.floor(height / BLOOM_SCALE);
    this.#columns = grid.columns;
    this.#rows = grid.rows;
    this.#targets = {
      cells: this.#texture(grid.columns, grid.rows, null, gl.NEAREST),
      scene: this.#target(grid.columns * 2, grid.rows * 4, gl.NEAREST),
      text: this.#target(width, height),
      light: [this.#target(width, height), this.#target(width, height)],
      bloom: [
        this.#target(bloomWidth, bloomHeight),
        this.#target(bloomWidth, bloomHeight),
      ],
    };
  }

  render(shot: Shot) {
    const { grid, clock, motion, tilt } = shot;
    const scene = shot.sceneBrightness > 0 ? shot.scene : undefined;
    if (grid.columns !== this.#columns || grid.rows !== this.#rows) {
      this.#resize(grid);
    }
    const targets = this.#targets;
    if (!targets) return;
    const gl = this.#gl;

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, targets.cells);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      grid.columns,
      grid.rows,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      grid.cells,
    );

    if (scene) {
      this.#draw(this.#scenes[scene.name], targets.scene, {
        time: motion,
        look: tilt,
        resolution: [targets.scene.width, targets.scene.height],
        ...this.#data,
        ...scene.uniforms,
      });
    }
    this.#draw(this.#text, targets.text, {
      cells: targets.cells,
      atlas: this.#atlas,
      scene: targets.scene.texture,
      sceneBrightness: scene ? shot.sceneBrightness : 0,
      grid: [grid.columns, grid.rows],
      parallax: [tilt[0] * 0.0035, tilt[1] * 0.0035],
    });

    const [previous, next] = targets.light;
    const frames = Math.min(LONGEST_FADE, (clock - this.#lastClock) * 60);
    this.#lastClock = clock;
    this.#draw(this.#persist, next, {
      current: targets.text.texture,
      previous: previous.texture,
      keep: PERSISTENCE ** Math.max(0, frames),
    });
    targets.light = [next, previous];

    const [across, down] = targets.bloom;
    this.#draw(this.#blur, across, {
      source: next.texture,
      direction: [1 / across.width, 0],
    });
    this.#draw(this.#blur, down, {
      source: across.texture,
      direction: [0, 1 / down.height],
    });
    this.#draw(this.#monitor, undefined, {
      source: next.texture,
      bloom: down.texture,
      resolution: [gl.canvas.width, gl.canvas.height],
      tilt,
      lines: grid.rows * (CELL.height / 2),
      time: motion,
      glitch: shot.glitch,
      power: shot.power,
    });
  }

  dispose() {
    this.#gl.getExtension("WEBGL_lose_context")?.loseContext();
  }

  #link(source: string): WebGLProgram {
    const gl = this.#gl;
    const program = gl.createProgram();
    const stages = [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, PRELUDE + source],
    ] as const;
    for (const [type, code] of stages) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error("The WebGL context was lost");
      gl.shaderSource(shader, code);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.bindAttribLocation(program, 0, "position");
    gl.linkProgram(program);
    return program;
  }

  #inspect(program: WebGLProgram): Program {
    const gl = this.#gl;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const logs = gl
        .getAttachedShaders(program)
        ?.map((shader) => gl.getShaderInfoLog(shader));
      throw new Error(`A shader didn't compile: ${logs?.join("\n")}`);
    }
    const locations = new Map<string, WebGLUniformLocation>();
    const count = Number(gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS));
    for (let index = 0; index < count; index++) {
      const name = gl.getActiveUniform(program, index)?.name.replace("[0]", "");
      if (name === undefined) continue;
      const location = gl.getUniformLocation(program, name);
      if (location) locations.set(name, location);
    }
    return { program, locations };
  }

  #location({ locations }: Program, name: string) {
    return locations.get(name) ?? null;
  }

  #texture(
    width: number,
    height: number,
    bytes: Uint8Array<ArrayBuffer> | null,
    filter: number,
  ): WebGLTexture {
    const gl = this.#gl;
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      bytes,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return texture;
  }

  #target(width: number, height: number, filter?: number): Target {
    const gl = this.#gl;
    const texture = this.#texture(width, height, null, filter ?? gl.LINEAR);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    );
    return { texture, framebuffer, width, height };
  }

  #release({ cells, scene, text, light, bloom }: Targets) {
    this.#gl.deleteTexture(cells);
    for (const target of [scene, text, ...light, ...bloom]) {
      this.#gl.deleteTexture(target.texture);
      this.#gl.deleteFramebuffer(target.framebuffer);
    }
  }

  #draw(shader: Program, target: Target | undefined, uniforms: Uniforms) {
    const gl = this.#gl;
    gl.useProgram(shader.program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(
      0,
      0,
      target?.width ?? gl.canvas.width,
      target?.height ?? gl.canvas.height,
    );
    let unit = 0;
    for (const [name, value] of Object.entries(uniforms)) {
      const location = this.#location(shader, name);
      if (typeof value === "number") {
        gl.uniform1f(location, value);
      } else if (value instanceof WebGLTexture) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value);
        gl.uniform1i(location, unit);
        unit += 1;
      } else {
        const [x, y] = value as Pair;
        gl.uniform2f(location, x, y);
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
