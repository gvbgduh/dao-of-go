import * as THREE from 'three';
import type { BoardSize } from '@dao-of-go/shared';
import { getHoshiPoints } from '../../go/boardState';

export const FIELD = 9.55;
export const SPAN = 8.9;
export const TOP = 0.25;
const outer = 10.25 / 2;
const inner = FIELD / 2;

export function crystalFrame() {
  // Cross-section travels up the outside, across the crown and down the bore.
  const profile = [[outer - .06, -TOP], [outer, -TOP + .06], [outer, TOP - .10],
    [outer - .10, TOP], [inner + .035, TOP], [inner, TOP - .035], [inner, -TOP]];
  const corners = [[-1,-1], [1,-1], [1,1], [-1,1]];
  const positions: number[] = [];
  const indices: number[] = [];
  for (let band = 0; band < profile.length; band++) {
    const lower = profile[band]!;
    const upper = profile[(band + 1) % profile.length]!;
    for (let side = 0; side < 4; side++) {
      const a = corners[side]!;
      const b = corners[(side + 1) % 4]!;
      const start = positions.length / 3;
      for (const [corner, level] of [[a,lower], [a,upper], [b,upper], [b,lower]] as const) {
        positions.push(corner[0]! * level[0]!, level[1]!, corner[1]! * level[0]!);
      }
      // On the -Z outer wall, up crossed with +X points outward (-Z).
      indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function surface(resolution: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = resolution;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not allocate a canvas for the board textures.');
  return ctx;
}

function texture(ctx: CanvasRenderingContext2D) {
  const map = new THREE.CanvasTexture(ctx.canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

export function fieldTexture(size: BoardSize, ornament: boolean, anisotropy: number) {
  const ctx = surface(2048);
  const unit = ctx.canvas.width / FIELD;
  ctx.scale(unit, unit);
  ctx.fillStyle = '#080b10';
  ctx.fillRect(0, 0, FIELD, FIELD);
  const margin = (FIELD - SPAN) / 2;
  const step = SPAN / (size - 1);
  ctx.strokeStyle = '#e5e8ed';
  ctx.lineWidth = .016;
  ctx.beginPath();
  for (let i = 0; i < size; i++) {
    const p = margin + step * i;
    ctx.moveTo(p, margin); ctx.lineTo(p, FIELD - margin);
    ctx.moveTo(margin, p); ctx.lineTo(FIELD - margin, p);
  }
  ctx.stroke();
  ctx.fillStyle = '#bbcad0';
  for (const point of getHoshiPoints(size)) {
    ctx.beginPath();
    ctx.arc(margin + step * point.col, margin + step * point.row, step * .06, 0, 2 * Math.PI);
    ctx.fill();
  }
  if (ornament) {
    const scroll = new Path2D('M .04 .91 Q .08 .55 .13 .48 C .27 .32 .03 .29 .08 .16 C .13 .04 .31 .13 .25 .22 C .20 .29 .12 .21 .18 .18 M .12 .45 C .23 .46 .28 .36 .22 .32 Q .16 .29 .16 .36');
    ctx.strokeStyle = '#64e3ee';
    ctx.lineWidth = .015;
    for (let corner = 0; corner < 4; corner++) {
      ctx.stroke(scroll);
      ctx.save();
      ctx.transform(0,1,1,0,0,0);
      ctx.stroke(scroll);
      ctx.restore();
      ctx.translate(FIELD, 0);
      ctx.rotate(Math.PI / 2);
    }
  }
  const map = texture(ctx);
  map.anisotropy = anisotropy;
  return map;
}

export function tableGrain() {
  const ctx = surface(256);
  const pixels = ctx.createImageData(256,256);
  let seed = 1987;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    const v = 217 + (seed >>> 27) + 5 * Math.sin(i / 1024 * Math.PI);
    pixels.data.set([v,v,v,255],i);
  }
  ctx.putImageData(pixels,0,0);
  const map = texture(ctx);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(56,56);
  return map;
}

// alphaMap samples the green channel, so this mask stores coverage as grayscale.
export function plinthMask() {
  const ctx = surface(256);
  const fade = ctx.createRadialGradient(128, 128, 76, 128, 128, 127);
  fade.addColorStop(0, 'white');
  fade.addColorStop(.35, '#dfdfdf');
  fade.addColorStop(.7, '#4e4e4e');
  fade.addColorStop(1, 'black');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(ctx.canvas);
}

export interface Surroundings {
  bg: string;
  aura: string;
  accent: string;
  tableTint: string;
  starTint: string;
  starCount: number;
  wisp?: string;
  lantern?: string;
}

export function skyTexture(theme: Surroundings) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not allocate the sky texture.');
  const { width, height } = canvas;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, width, height);

  // Wrap the atmospheric bands across the longitude seam.
  for (const offset of [-1, 0, 1]) {
    for (const [x, y, rx, ry] of [[.17, .38, .38, .31], [.67, .63, .40, .34]] as const) {
      ctx.save();
      ctx.translate((x + offset) * width, y * height);
      ctx.scale(rx * width, ry * height);
      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      glow.addColorStop(0, theme.aura);
      glow.addColorStop(.55, theme.aura + '88');
      glow.addColorStop(1, theme.aura + '00');
      ctx.fillStyle = glow;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
  }

  for (const offset of [-1, 0, 1]) {
    for (let i = 0; i < 5; i++) {
      const color = theme.wisp ?? theme.lantern;
      if (!color) break;
      ctx.save();
      ctx.translate((offset + i / 5 + .08) * width, (.45 + .11 * Math.sin(i * 2)) * height);
      ctx.rotate(theme.wisp ? .22 * Math.cos(i) : 0);
      ctx.scale(theme.wisp ? 175 : 23, theme.wisp ? 11 : 33);
      const halo = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      halo.addColorStop(0, color + (theme.wisp ? '88' : 'dd'));
      halo.addColorStop(.35, color + '55');
      halo.addColorStop(1, color + '00');
      ctx.fillStyle = halo;
      ctx.fillRect(-1, -1, 2, 2);
      ctx.restore();
    }
  }
  const map = texture(ctx);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.wrapS = THREE.RepeatWrapping;
  return map;
}

export function contactShadow() {
  const ctx = surface(256);
  ctx.filter = 'blur(5px)';
  ctx.fillRect(16,16,224,224);
  return texture(ctx);
}

// Baked virtual stone silhouette and its reflected softbox, faded into the lacquer.
export function reflection(white: boolean) {
  const ctx = surface(192);
  ctx.scale(1.5, 1.5);
  ctx.filter = 'blur(1px)';
  ctx.beginPath();
  ctx.ellipse(64,64,55,47,0,0,2*Math.PI);
  ctx.fillStyle = white ? '#555c62' : '#031116';
  ctx.fill();
  ctx.strokeStyle = white ? '#e5e7e9' : '#59838b';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(63,66,46,33,-.17,.3,2.2);
  ctx.stroke();
  return texture(ctx);
}
