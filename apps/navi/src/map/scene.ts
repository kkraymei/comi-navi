import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibre } from 'maplibre-gl';
import type { Extent, GeoFrame, Vec2 } from '@cmmap/core';
import { CUT, MATS, Mesh, STRIDE, type Mat, type SceneMeshes } from './mesh.ts';
import type { MapTheme } from './theme.ts';

/** 完整外观时的剖切高度：高于一切建筑部件 */
const OPEN = 90;
const DURATION = 420;

const VERT = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in float aKey; layout(location=2) in vec3 aNormal; layout(location=3) in uint aMat;
uniform mat4 uMatrix; uniform float uBias, uWide; uniform vec3 uShadow;
out vec3 vPos; out float vKey; out vec3 vNormal; flat out uint vMat;
void main() {
  vec3 p = aPos;
  if (uWide > 0.0) p.xy += aNormal.xy * uWide;
  if (uShadow.z > 0.0) p = vec3(p.xy + uShadow.xy * p.z, 0.0);
  vPos = p; vKey = aKey; vNormal = uWide > 0.0 ? vec3(0.0, 0.0, 1.0) : aNormal; vMat = aMat;
  gl_Position = uMatrix * vec4(p, 1.0);
  gl_Position.z = min(gl_Position.z - uBias * gl_Position.w, gl_Position.w * 0.99999);
}`;
const FRAG = `#version 300 es
precision highp float;
in vec3 vPos; in float vKey; in vec3 vNormal; flat in uint vMat;
uniform vec3 uPalette[${MATS.length}]; uniform vec3 uFog, uShadow;
uniform vec4 uExtent;
uniform float uCut, uAlpha, uFloor, uFade, uFlip; uniform int uMode;
out vec4 color;
const uint WALL = ${MATS.indexOf('wall')}u, SECTION = ${MATS.indexOf('section')}u, GLASS = ${MATS.indexOf('glass')}u, METAL = ${MATS.indexOf('metal')}u, BUILDING = ${MATS.indexOf('building')}u, EDGE = ${MATS.indexOf('edge')}u, COLUMN = ${MATS.indexOf('column')}u;
/** 抗锯齿的等距细线；间距小于几个像素时淡出 */
float seam(float v, float gap) { float d = v / gap, w = fwidth(d); return (1.0 - smoothstep(0.0, w * 1.5, abs(fract(d - 0.5) - 0.5))) * (1.0 - smoothstep(0.12, 0.35, w)); }
void main() {
  if (uMode == 0 && vKey > uCut) discard;
  if (uMode == 1 && vKey <= uCut) discard;
  // 可观察范围以外逐渐隐去；xy 圆心，z 半径，w 远景宽度
  float off = distance(vPos.xy, uExtent.xy) - uExtent.z, seen = 1.0 - smoothstep(0.0, 1.0, off / max(uExtent.w, 1.0));
  if (seen <= 0.004) discard;
  if (uShadow.z > 0.0) { gl_FragDepth = 0.5; color = vec4(0.0, 0.0, 0.0, uAlpha); return; }
  gl_FragDepth = gl_FragCoord.z;
  vec3 c = uPalette[vMat];
  bool front = gl_FrontFacing == (uFlip < 0.5);
  if ((vMat == WALL || vMat == COLUMN) && !front) c = uPalette[SECTION];
  else if (vMat != EDGE) {
    vec3 n = normalize(vNormal); if (!front) n = -n;
    float l = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.35, 0.82)));
    c *= mix(0.72, 1.03, l);
    if (abs(n.z) < 0.35) {
      if (vMat == GLASS || vMat == BUILDING) c *= 1.0 - 0.13 * seam(vPos.z, vMat == GLASS ? 2.4 : 3.6);
      if (vMat == GLASS) c *= 1.0 - 0.10 * seam(abs(n.x) > abs(n.y) ? vPos.y : vPos.x, 4.0);
      c *= mix(0.88, 1.0, clamp((vPos.z - uFloor) / 14.0, 0.0, 1.0));
    } else if (vMat == METAL || vMat == GLASS) c *= 1.0 - 0.09 * max(seam(vPos.x, 9.0), seam(vPos.y, 9.0));
  }
  c = mix(c, uFog, uFade * (1.0 - smoothstep(uFloor - 2.0, uFloor - 0.9, vPos.z)));
  color = vec4(c, 1.0) * uAlpha * seen;
}`;
const BVERT = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aOffset; layout(location=2) in vec2 aUv;
uniform mat4 uMatrix; uniform vec2 uView; out vec2 vUv;
void main() { vUv = aUv; gl_Position = uMatrix * vec4(aPos, 1.0); gl_Position.xy += aOffset * 2.0 / uView * gl_Position.w; gl_Position.z = 0.0; }`;
const BFRAG = `#version 300 es
precision mediump float; in vec2 vUv; uniform sampler2D uAtlas; out vec4 color; void main() { color = texture(uAtlas, vUv); }`;

/** 图集里的一张贴图；anchor 是贴图内对准三维点的位置（0–1，左上为原点） */
export interface Billboard { id?: string; at: Vec2; z: number; image: HTMLCanvasElement; ratio: number; anchor: [number, number]; pin: boolean }
interface Placed extends Billboard { u: [number, number, number, number]; w: number; h: number }

interface Gpu { vao: WebGLVertexArrayObject; vbo: WebGLBuffer; ibo: WebGLBuffer; n: number }
const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

/**
 * 场馆的立体图层。单层视图把整个世界下移所选楼层的标高，让该层地面恰好落在 z=0：
 * 底图引擎自带的文字、标记、路线都画在 z=0 平面，点按换算也在这个平面上，因此与模型始终对齐。
 */
export class SceneLayer implements CustomLayerInterface {
  readonly id = 'scene';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;
  /** 没有显示时不占用绘制时间 */
  private mode: 'off' | 'floor' | 'full' = 'off';
  private map: MapLibre | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private prog: WebGLProgram | null = null;
  private bprog: WebGLProgram | null = null;
  private u: Record<string, WebGLUniformLocation | null> = {};
  private bu: Record<string, WebGLUniformLocation | null> = {};
  private gpu = new Map<string, Gpu>();
  private meshes = new Map<string, Mesh>();
  private stale = new Set<string>();
  private boards: Placed[] = [];
  private atlas: { canvas: HTMLCanvasElement; tex: WebGLTexture | null; dirty: boolean } | null = null;
  private bbuf: { vao: WebGLVertexArrayObject; vbo: WebGLBuffer } | null = null;
  private model: Float64Array;
  private flip: boolean;
  private last: Float64Array | null = null;
  /** 剖切高度与世界下移量：起点、终点、开始时间 */
  private from = { cut: OPEN, shift: 0 };
  private to = { cut: OPEN, shift: 0 };
  private start = 0;

  private readonly theme: MapTheme;
  private readonly extent: Extent;

  constructor(geo: GeoFrame, theme: MapTheme, extent: Extent) {
    this.theme = theme;
    this.extent = extent;
    // 局部米制坐标 → 墨卡托单位坐标；场馆尺度内是仿射变换
    const merc = (p: Vec2) => { const [lng, lat] = geo.toLngLat(p); return [(lng + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2] as const; };
    const D = 500, o = merc([0, 0]), xa = merc([D, 0]), xb = merc([-D, 0]), ya = merc([0, D]), yb = merc([0, -D]);
    const ax = (xa[0] - xb[0]) / (2 * D), ay = (xa[1] - xb[1]) / (2 * D), bx = (ya[0] - yb[0]) / (2 * D), by = (ya[1] - yb[1]) / (2 * D);
    this.model = Float64Array.from([ax, ay, 0, 0, bx, by, 0, 0, 0, 0, Math.hypot(ax, ay), 0, o[0], o[1], 0, 1]);
    // 墨卡托 y 向下，裁剪空间 y 向上，正常情况正好抵消
    this.flip = ax * by - ay * bx > 0;
  }

  setMeshes(m: Partial<SceneMeshes> & { marks?: Mesh; route?: Mesh }): void {
    for (const [k, v] of Object.entries(m)) { this.meshes.set(k, v as Mesh); this.stale.add(k); }
    this.map?.triggerRepaint();
  }

  setBillboards(list: Billboard[]): void {
    const canvas = document.createElement('canvas'), W = 2048;
    let x = 0, y = 0, row = 0;
    const spots = list.map((b) => { if (x + b.image.width + 2 > W) { x = 0; y += row + 2; row = 0; } const s = [x, y] as const; x += b.image.width + 2; row = Math.max(row, b.image.height); return s; });
    canvas.width = W; canvas.height = Math.min(4096, 2 ** Math.ceil(Math.log2(Math.max(64, y + row))));
    const g = canvas.getContext('2d')!;
    this.boards = list.map((b, i) => {
      const [sx, sy] = spots[i]!; g.drawImage(b.image, sx, sy);
      return { ...b, w: b.image.width / b.ratio, h: b.image.height / b.ratio, u: [sx / W, sy / canvas.height, (sx + b.image.width) / W, (sy + b.image.height) / canvas.height] };
    });
    this.atlas = { canvas, tex: this.atlas?.tex ?? null, dirty: true };
    this.map?.triggerRepaint();
  }

  /** 切换显示方式；elevation 为所选楼层标高 */
  show(mode: 'off' | 'floor' | 'full', elevation = 0): void {
    const now = this.current(), to = mode === 'floor' ? { cut: elevation + CUT, shift: elevation } : { cut: OPEN, shift: 0 };
    this.from = this.mode === 'off' ? { cut: Math.min(OPEN, to.cut + 30), shift: to.shift } : now;
    this.to = to;
    this.start = reduced?.matches ? 0 : performance.now();
    this.mode = mode;
    this.map?.triggerRepaint();
  }
  private current(): { cut: number; shift: number; moving: boolean } {
    const t = Math.min(1, (performance.now() - this.start) / DURATION), k = 1 - (1 - t) ** 3;
    return { cut: this.from.cut + (this.to.cut - this.from.cut) * k, shift: this.from.shift + (this.to.shift - this.from.shift) * k, moving: t < 1 };
  }

  onAdd(map: MapLibre, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;
    this.gl = gl as WebGL2RenderingContext;
    this.gpu.clear(); this.bbuf = null;
    for (const k of this.meshes.keys()) this.stale.add(k);
    if (this.atlas) { this.atlas.tex = null; this.atlas.dirty = true; }
    this.prog = program(this.gl, VERT, FRAG); this.bprog = program(this.gl, BVERT, BFRAG);
    const loc = (p: WebGLProgram, names: string[]) => Object.fromEntries(names.map((n) => [n, this.gl!.getUniformLocation(p, n)]));
    this.u = loc(this.prog, ['uMatrix', 'uBias', 'uWide', 'uShadow', 'uPalette', 'uFog', 'uCut', 'uAlpha', 'uFloor', 'uFade', 'uFlip', 'uMode', 'uExtent']);
    this.bu = loc(this.bprog, ['uMatrix', 'uView', 'uAtlas']);
  }
  onRemove(): void {
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      for (const g of this.gpu.values()) { gl.deleteVertexArray(g.vao); gl.deleteBuffer(g.vbo); gl.deleteBuffer(g.ibo); }
      gl.deleteProgram(this.prog); gl.deleteProgram(this.bprog);
      if (this.atlas?.tex) gl.deleteTexture(this.atlas.tex);
      if (this.bbuf) { gl.deleteVertexArray(this.bbuf.vao); gl.deleteBuffer(this.bbuf.vbo); }
    }
    this.map = null; this.gl = null; this.gpu.clear(); this.bbuf = null;
  }

  private upload(gl: WebGL2RenderingContext): void {
    for (const k of this.stale) {
      const d = this.meshes.get(k)!.data();
      const g = this.gpu.get(k) ?? { vao: gl.createVertexArray()!, vbo: gl.createBuffer()!, ibo: gl.createBuffer()!, n: 0 };
      gl.bindVertexArray(g.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.vbo); gl.bufferData(gl.ARRAY_BUFFER, d.vertices, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, g.ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, d.indices, gl.STATIC_DRAW);
      for (let i = 0; i < 4; i++) gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, STRIDE, 12);
      gl.vertexAttribPointer(2, 3, gl.BYTE, true, STRIDE, 16); gl.vertexAttribIPointer(3, 1, gl.UNSIGNED_BYTE, STRIDE, 19);
      g.n = d.indices.length;
      this.gpu.set(k, g);
    }
    this.stale.clear();
  }

  render(raw: WebGLRenderingContext | WebGL2RenderingContext, args: CustomRenderMethodInput): void {
    if (this.mode === 'off' || !this.prog || !this.map) { this.last = null; return; }
    const gl = raw as WebGL2RenderingContext, t = this.theme.scene, u = this.u, full = this.mode === 'full';
    this.upload(gl);
    const { cut, shift, moving } = this.current();
    const m = this.model.slice(); m[14] = -shift * m[10]!;
    const matrix = multiply(args.defaultProjectionData.mainMatrix as ArrayLike<number>, m);
    this.last = matrix;
    const zoom = this.map.getZoom(), pxPerMeter = 2 ** zoom / 63617;

    gl.useProgram(this.prog);
    gl.uniformMatrix4fv(u['uMatrix']!, false, Float32Array.from(matrix));
    gl.uniform3fv(u['uPalette']!, this.palette());
    gl.uniform3fv(u['uFog']!, rgb(this.theme.land));
    gl.uniform4f(u['uExtent']!, ...this.extent.center, this.extent.radius, this.extent.surround);
    gl.uniform1f(u['uCut']!, cut); gl.uniform1f(u['uFloor']!, shift); gl.uniform1f(u['uFlip']!, this.flip ? 1 : 0);
    gl.uniform1f(u['uFade']!, full || shift < 1 ? 0 : 0.5);
    const set = (o: { mode?: 0 | 1 | 2; alpha?: number; bias?: number; wide?: number; shadow?: boolean }) => {
      gl.uniform1i(u['uMode']!, o.mode ?? 2); gl.uniform1f(u['uAlpha']!, o.alpha ?? 1); gl.uniform1f(u['uBias']!, o.bias ?? 0); gl.uniform1f(u['uWide']!, o.wide ?? 0);
      gl.uniform3f(u['uShadow']!, 0.42, -0.3, o.shadow ? 1 : 0);
    };
    const draw = (k: string, lines = false) => { const g = this.gpu.get(k); if (!g?.n) return; gl.bindVertexArray(g.vao); gl.drawElements(lines ? gl.LINES : gl.TRIANGLES, g.n, gl.UNSIGNED_INT, 0); };
    /** 先写深度再上色，半透明表面互不叠加 */
    const film = (k: string, mode: 1 | 2, alpha: number) => {
      gl.colorMask(false, false, false, false); set({ mode, alpha }); draw(k);
      gl.colorMask(true, true, true, true); draw(k);
    };
    gl.disable(gl.CULL_FACE); gl.disable(gl.STENCIL_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.colorMask(true, true, true, true); gl.depthRange(0, 1);

    // 地面与道路：按先后顺序覆盖
    gl.disable(gl.DEPTH_TEST);
    set({}); draw('ground');
    // 投影：同一像素只压暗一次
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT); gl.depthFunc(gl.LESS);
    set({ mode: full ? 2 : 0, alpha: t.shadow, shadow: true });
    if (full) draw('city');
    if (full || shift > 1) draw('venue');
    gl.clear(gl.DEPTH_BUFFER_BIT); gl.depthFunc(gl.LEQUAL);

    // 剖切面以下
    set({ mode: 0 }); draw('venue');
    if (!full && zoom >= 14.6) draw('furniture');
    if (!full) draw('marks');
    set({ mode: 0, alpha: t.edge, bias: 2e-5 }); draw('venueEdges', true);
    // 周边建筑：单层视图里半透明，不挡住会场
    if (full) { set({}); draw('far'); } else film('far', 2, 0.42);
    if (full) { set({}); draw('city'); set({ alpha: t.edge * 0.6, bias: 2e-5 }); draw('cityEdges', true); } else { film('city', 2, 0.42); set({ alpha: 0.12, bias: 2e-5 }); draw('cityEdges', true); }
    // 剖切面以上：虚化
    if (cut < OPEN - 1) { const near = 1 - 0.65 * Math.min(1, Math.max(0, (zoom - 17.4) / 1.4)); film('venue', 1, t.ghost * near); set({ mode: 1, alpha: t.ghostEdge * near, bias: 2e-5 }); draw('venueEdges', true); }
    if (full) {
      const wide = Math.max(3.2, 6 / pxPerMeter);
      gl.disable(gl.DEPTH_TEST); set({ alpha: 0.38, wide }); draw('route');
      gl.enable(gl.DEPTH_TEST); set({ wide, bias: 1e-4 }); draw('route');
      this.drawBoards(gl, matrix);
    }
    gl.bindVertexArray(null);
    if (moving) this.map.triggerRepaint();
  }

  private palette(): Float32Array {
    const t = this.theme, s = t.scene;
    const c: Record<Mat, string> = {
      land: t.land, water: t.water, park: t.park, parking: t.parking, plaza: t.plaza, road: t.road, path: t.path, rail: t.rail, subway: s.subway, building: s.building, wall: s.wall, section: t.hallLine, hall: t.hall, corridor: t.corridor, closed: t.closed, slab: s.slab,
      desk: s.desk, deskBlocked: t.deskBlocked, corp: t.corp, structure: s.structure, roof: s.roof, metal: s.metal, glass: s.glass, column: s.column, deck: s.deck, cosplay: s.cosplay,
      p1: s.priority[0]!, p2: s.priority[1]!, p3: s.priority[2]!, p4: s.priority[3]!, done: s.done, route: t.route, routeRest: t.routeRest, edge: s.line,
    };
    return Float32Array.from(MATS.flatMap((m) => rgb(c[m])));
  }

  /** 三维点 → 容器内像素；在镜头后方返回 null */
  private project(m: ArrayLike<number>, [x, y]: Vec2, z: number): [number, number] | null {
    const c = this.map!.getContainer(), w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    if (w <= 0) return null;
    return [(((m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w + 1) / 2) * c.clientWidth, ((1 - (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w) / 2) * c.clientHeight];
  }

  private drawBoards(gl: WebGL2RenderingContext, matrix: Float64Array): void {
    if (!this.boards.length || !this.atlas) return;
    // 馆名互相遮挡时只留先到的；用户标记全部显示，画在最上层
    const taken: [number, number, number, number][] = [], shown: Placed[] = [];
    for (const b of this.boards) {
      if (b.pin) { shown.push(b); continue; }
      const p = this.project(matrix, b.at, b.z);
      if (!p) continue;
      const r: [number, number, number, number] = [p[0] - b.w * b.anchor[0], p[1] - b.h * b.anchor[1], p[0] + b.w * (1 - b.anchor[0]), p[1] + b.h * (1 - b.anchor[1])];
      if (taken.some((q) => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) continue;
      taken.push(r); shown.push(b);
    }
    shown.sort((a, b) => Number(a.pin) - Number(b.pin));
    const d = new Float32Array(shown.length * 42);
    shown.forEach((b, i) => {
      const x0 = -b.w * b.anchor[0], y0 = b.h * b.anchor[1], [u0, v0, u1, v1] = b.u;
      ([[x0, y0, u0, v0], [x0, y0 - b.h, u0, v1], [x0 + b.w, y0, u1, v0], [x0 + b.w, y0, u1, v0], [x0, y0 - b.h, u0, v1], [x0 + b.w, y0 - b.h, u1, v1]] as const)
        .forEach((q, j) => d.set([b.at[0], b.at[1], b.z, ...q], (i * 6 + j) * 7));
    });
    if (!this.bbuf) {
      this.bbuf = { vao: gl.createVertexArray()!, vbo: gl.createBuffer()! };
      gl.bindVertexArray(this.bbuf.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.bbuf.vbo);
      for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 28, 12); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 28, 20);
    }
    gl.useProgram(this.bprog); gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0);
    this.atlas.tex ??= gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex);
    if (this.atlas.dirty) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.canvas);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.atlas.dirty = false;
    }
    const c = this.map!.getContainer();
    gl.uniform1i(this.bu['uAtlas']!, 0); gl.uniform2f(this.bu['uView']!, c.clientWidth, c.clientHeight);
    gl.uniformMatrix4fv(this.bu['uMatrix']!, false, Float32Array.from(matrix));
    gl.bindVertexArray(this.bbuf.vao); gl.bindBuffer(gl.ARRAY_BUFFER, this.bbuf.vbo); gl.bufferData(gl.ARRAY_BUFFER, d, gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLES, 0, shown.length * 6);
  }

  /** 完整外观里点中的用户标记 */
  pick(pt: { x: number; y: number }): string | null {
    if (this.mode !== 'full' || !this.last) return null;
    let best: string | null = null, d = 26;
    for (const b of this.boards) {
      if (!b.pin || !b.id) continue;
      const p = this.project(this.last, b.at, b.z);
      if (!p) continue;
      const e = Math.hypot(p[0] + b.w * (0.5 - b.anchor[0]) - pt.x, p[1] + b.h * (0.4 - b.anchor[1]) - pt.y);
      if (e < d) { d = e; best = b.id; }
    }
    return best;
  }
}

function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s); }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`着色器编译失败：${gl.getProgramInfoLog(p) || (gl.getAttachedShaders(p) ?? []).map((s) => gl.getShaderInfoLog(s)).join('\n')}`);
  return p;
}
/** 列主序 a × b，双精度 */
function multiply(a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  return o;
}
