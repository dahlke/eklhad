import type { BufferGeometry } from "three";
import { arch, around, ball, box, columns, corners, dome, gate, landmarkShape, lattice, merge, onion, pair, peak, rod, suspension, times, tube } from "../globe/models";

/* What stands at the front of a town's dot scene: the landmark it has on the globe, and for some
   cities more of what they are known for. Each is drawn as dots, shaded like a halftone print. */

export interface Sight {
	x: number;     // middle, across the panel from 0 to 1
	row: number;   // how far back, from 0 at the front to 1
	tall: number;  // height, as a part of the panel's height
	wide?: number; // but no wider than this part of the panel's width
	turn?: number; // which way it is turned, in radians
	shape: () => BufferGeometry | undefined;
}
type Geos = Parameters<typeof merge>[0];
const INK = "#ffffff", DIM = "#8a8f96", DARK = "#3a3f46";
const sight = (x: number, row: number, tall: number, make: () => Geos, more: Partial<Sight> = {}): Sight => ({ x, row, tall, ...more, shape: () => merge(make()) });

const wheel = () => [
	...times(40, (i) => { const a = (i / 40) * 2 * Math.PI, b = ((i + 1) / 40) * 2 * Math.PI; return rod([Math.cos(a) * 0.46, 0.54 + Math.sin(a) * 0.46, 0], [Math.cos(b) * 0.46, 0.54 + Math.sin(b) * 0.46, 0], 0.02, INK); }),
	...around(16, 0.45, (x, y) => rod([0, 0.54, 0], [x, 0.54 + y, 0], 0.005, DIM)), ...around(20, 0.5, (x, y) => ball(0.026, INK, x, 0.54 + y)),
	...pair((s) => rod([s * 0.24, 0, 0.12], [0, 0.54, 0.03], 0.028, INK)), ball(0.04, INK, 0, 0.54),
];
const towerBridge = () => [
	box(2.5, 0.05, 0.16, INK, 0, 0.27), ...pair((z) => box(0.62, 0.035, 0.03, INK, 0, 0.66, z * 0.07)), box(0.62, 0.02, 0.14, DIM, 0, 0.74),
	...pair((s) => [
		box(0.34, 0.16, 0.34, DIM, s * 0.42), box(0.23, 0.68, 0.23, INK, s * 0.42, 0.14), ...times(4, (i) => pair((x) => box(0.05, 0.08, 0.24, DARK, s * 0.42 + x * 0.05, 0.36 + i * 0.12))), arch(0.07, 0.02, DARK, s * 0.42, 0.33, 0.12),
		tube(0.15, 0, 0.24, INK, s * 0.42, 0.82, 0, 4), ...corners((x, z) => [tube(0.032, 0.032, 0.72, INK, s * 0.42 + x * 0.12, 0.14, z * 0.12, 8), tube(0.04, 0, 0.13, INK, s * 0.42 + x * 0.12, 0.86, z * 0.12, 8)]),
		box(0.15, 0.36, 0.2, INK, s * 1.16, 0.14), tube(0.1, 0, 0.1, INK, s * 1.16, 0.5, 0, 4),
		...pair((z) => times(8, (i) => { const y = (t: number) => 0.3 + 0.36 * (1 - t) ** 2 + 0.16 * t ** 3, at = (t: number) => s * (0.54 + t * 0.56); return [rod([at(i / 8), y(i / 8), z * 0.08], [at((i + 1) / 8), y((i + 1) / 8), z * 0.08], 0.018, INK), rod([at(i / 8), 0.3, z * 0.08], [at(i / 8), y(i / 8), z * 0.08], 0.006, DIM)]; })),
	]),
];
const shard = () => [tube(0.17, 0.015, 1, INK, 0, 0, 0, 4), ...pair((s) => rod([s * 0.04, 0.8, 0.02], [s * 0.025, 1.05, 0], 0.008, INK)), ...times(11, (i) => tube(0.176 - i * 0.0152, 0.174 - i * 0.0152, 0.012, DARK, 0, 0.06 + i * 0.08, 0, 4))];
const stPauls = () => [box(0.9, 0.3, 0.5, INK), ...columns(8, 0.5, 0.29, 0.24, INK, 0.02), box(0.56, 0.05, 0.1, INK, 0, 0.27, 0.27), tube(0.26, 0.24, 0.16, INK, 0, 0.3), ...around(18, 0.27, (x, z) => tube(0.014, 0.014, 0.14, DIM, x, 0.31, z, 6)), ball(0.23, INK, 0, 0.46, 0, 1.15), tube(0.05, 0.045, 0.14, INK, 0, 0.7), ball(0.04, INK, 0, 0.86), box(0.015, 0.12, 0.015, INK, 0, 0.88), ...pair((s) => [box(0.13, 0.5, 0.13, INK, s * 0.38, 0, 0.24), tube(0.07, 0.02, 0.14, INK, s * 0.38, 0.5, 0.24)])];
const steps = (widths: number[], floors: number[], spire: number) => { let y = 0; return [...widths.map((w, i) => { const b = box(w, floors[i], w * 0.75, INK, 0, y); y += floors[i]; return b; }), ...widths.flatMap((w, i) => { const top = floors.slice(0, i + 1).reduce((a, b) => a + b, 0), n = Math.max(2, Math.round(w / 0.05)); return times(n - 1, (j) => box(0.012, floors[i] * 0.94, w * 0.76, DARK, ((j + 1) / n - 0.5) * w, top - floors[i])); }), rod([0, y, 0], [0, y + spire, 0], 0.014, INK, 0.003)]; };
const freedom = () => [tube(0.16, 0.12, 0.84, INK, 0, 0.04, 0, 8), box(0.25, 0.06, 0.25, DIM), rod([0, 0.88, 0], [0, 1.15, 0], 0.012, INK, 0.003)];
const skytree = () => [tube(0.1, 0.05, 0.7, INK, 0, 0, 0, 12), ...times(9, (i) => tube(0.0968 - i * 0.005, 0.0968 - i * 0.005, 0.012, DIM, 0, 0.06 + i * 0.07)), tube(0.05, 0.1, 0.05, INK, 0, 0.62), tube(0.1, 0.09, 0.04, INK, 0, 0.67), tube(0.04, 0.035, 0.12, INK, 0, 0.7), tube(0.06, 0.05, 0.05, INK, 0, 0.8), rod([0, 0.85, 0], [0, 1.15, 0], 0.016, INK, 0.004)];
const pagoda = () => [...times(5, (i) => { const w = 0.32 - i * 0.035, y = i * 0.17; return [box(w, 0.12, w, DIM, 0, y), tube(w * 1.15, w * 0.6, 0.055, INK, 0, y + 0.11, 0, 4)]; }), rod([0, 0.84, 0], [0, 1.08, 0], 0.012, INK, 0.004)];
const harbourBridge = () => [box(2.3, 0.05, 0.14, INK, 0, 0.3), ...pair((s) => corners((_, z) => box(0.12, 0.44, 0.07, INK, s * 0.86, 0, z * 0.08))), ...pair((z) => times(20, (i) => {
	const at = (k: number) => -0.82 + (k / 20) * 1.64, low = (k: number) => 0.2 + 0.52 * (1 - (at(k) / 0.82) ** 2), high = (k: number) => low(k) + 0.13 + 0.05 * (at(k) / 0.82) ** 2;
	return [rod([at(i), low(i), z * 0.07], [at(i + 1), low(i + 1), z * 0.07], 0.014, INK), rod([at(i), high(i), z * 0.07], [at(i + 1), high(i + 1), z * 0.07], 0.014, INK), rod([at(i), low(i), z * 0.07], [at(i), high(i), z * 0.07], 0.008, INK), rod([at(i), Math.min(0.32, low(i)), z * 0.07], [at(i), Math.max(0.32, low(i)), z * 0.07], 0.005, DIM)];
}))];
// Ribs fanned from a heel at x up to a tip, like the real shells
const sails = () => [box(1.7, 0.1, 0.6, DIM), ...[0.16, -0.16].flatMap((z, row) => ([[-0.5, 0.42, 1], [-0.28, 0.6, 1], [0.0, 0.8, 1], [0.34, 0.55, 1], [0.62, 0.34, -1]] as const).flatMap(([x, h, way]) => times(10, (i) => {
	const t = i / 9; return rod([x + row * 0.14, 0.1, z], [x + row * 0.14 + way * h * (0.4 - 0.95 * t), 0.1 + h * (1 - t ** 2.2), z * (1 - 0.5 * t)], 0.012, i ? INK : DIM, 0.045);
})))];
const sacreCoeur = () => [box(0.7, 0.32, 0.5, INK), ...times(3, (i) => arch(0.07, 0.02, DARK, (i - 1) * 0.2, 0.1, 0.26)), tube(0.16, 0.15, 0.2, INK, 0, 0.32), ball(0.16, INK, 0, 0.54, 0, 1.6), tube(0.03, 0.02, 0.12, INK, 0, 0.78), ...pair((s) => [tube(0.08, 0.08, 0.14, INK, s * 0.25, 0.32, 0.1), ball(0.08, INK, s * 0.25, 0.46, 0.1, 1.6)])];
const stPeters = () => [box(1.2, 0.3, 0.4, INK), ...columns(8, 1, 0.22, 0.26, INK), box(1.24, 0.05, 0.46, INK, 0, 0.3), ...times(9, (i) => ball(0.025, INK, (i - 4) * 0.13, 0.38, 0.2, 2)), tube(0.27, 0.25, 0.16, INK, 0, 0.34, -0.1), ...dome(0.25, INK, 0, 0.5, -0.1, 1.25)];

const hero = (name: string, more: Partial<Sight> = {}): Sight => ({ x: 0.7, row: 0.2, tall: 0.46, wide: 0.6, turn: 0.4, shape: () => landmarkShape(name), ...more });
const SETS: Record<string, () => Sight[]> = {
	"London": () => [
		sight(0.95, 0.62, 0.3, shard, { turn: 0.3 }), sight(0.5, 0.5, 0.23, wheel, { turn: 0.5 }),
		hero("London", { x: 0.6, row: 0.32, tall: 0.42, wide: 0.72, turn: 0.35 }), sight(0.88, 0.2, 0.13, stPauls, { turn: -0.3 }), sight(0.62, 0.06, 0.3, towerBridge, { wide: 0.7, turn: 0.22 }),
	],
	"Paris": () => [sight(0.94, 0.6, 0.13, sacreCoeur), hero("Paris", { x: 0.68, tall: 0.58 }), sight(0.9, 0.1, 0.13, () => gate(INK, DIM), { turn: -0.35 })],
	"New York": () => [
		sight(0.56, 0.62, 0.24, () => steps([0.26, 0.18, 0.1, 0.05], [0.3, 0.28, 0.18, 0.08], 0.2)), sight(0.92, 0.5, 0.38, freedom, { turn: 0.6 }), sight(0.78, 0.6, 0.3, () => steps([0.36, 0.28, 0.2, 0.1, 0.05], [0.16, 0.24, 0.4, 0.06, 0.05], 0.2)),
		sight(0.74, 0.4, 0.2, () => suspension(INK), { wide: 0.6, turn: 0.25 }), hero("New York", { x: 0.6, row: 0.08, tall: 0.4, turn: 0.15 }),
	],
	"Tokyo": () => [sight(0.66, 0.85, 0.2, () => peak(1.1, 0.9, DIM, 0, 0, 24), { wide: 0.7 }), sight(0.93, 0.5, 0.4, skytree), hero("Tokyo", { x: 0.66, tall: 0.5 }), sight(0.9, 0.08, 0.2, pagoda)],
	"Rome": () => [sight(0.72, 0.6, 0.18, stPeters, { wide: 0.6 }), hero("Rome", { row: 0.16, tall: 0.24, wide: 0.72 })],
	"Sydney": () => [sight(0.66, 0.5, 0.2, harbourBridge, { wide: 0.72, turn: 0.3 }), sight(0.64, 0.12, 0.26, sails, { wide: 0.66, turn: 0.2 })],
	"Seattle": () => [sight(0.6, 0.85, 0.2, () => peak(1, 0.8, DIM, 0, 0, 18), { wide: 0.7 }), hero("Seattle", { x: 0.76, tall: 0.52 })],
	"Las Vegas": () => [sight(0.93, 0.5, 0.26, wheel, { turn: 0.5 }), sight(0.6, 0.46, 0.26, () => lattice(INK, INK)), hero("Las Vegas", { row: 0.12, tall: 0.26, wide: 0.66 })],
	"Los Angeles": () => [hero("Los Angeles", { x: 0.62, wide: 0.84, turn: 0.06 })],
	"Saint Petersburg": () => [hero("Saint Petersburg"), sight(0.92, 0.5, 0.2, () => [box(0.2, 0.4, 0.2, INK), ...onion(0.12, INK, 0, 0.5)])],
};
export const sightsFor = (name: string): Sight[] => SETS[name]?.() ?? [hero(name)];

export interface Mark {
	x: number; row: number; base: number; // where it stands; base is in meters above the water
	cell: number;        // how many meters apart its dots are
	dots: Float32Array;  // across from the middle, up from the ground, and how light: 0-1, or 2 along an edge
	spans: Int16Array;   // its outline, to hide what is behind: up, left, right
}
const GAP = 2.3; // pixels between dots, on a panel 800 tall

// Draws a sight into a small grid with a depth buffer, then keeps one dot per cell
export function drawSight(s: Sight, aspect: number, meterAt: (row: number) => number): Omit<Mark, "base"> | null {
	const geo = s.shape();
	if (!geo) return null;
	const turn = s.turn ?? 0.4, cos = Math.cos(turn), sin = Math.sin(turn), tip = 0.13, ct = Math.cos(tip), st = Math.sin(tip);
	const p = geo.attributes.position, c = geo.attributes.color, n = p.count, at = new Float32Array(n * 3);
	let left = Infinity, right = -Infinity, low = Infinity, high = -Infinity;
	for (let i = 0; i < n; i++) {
		const above = Math.max(0, p.getY(i)); // hills are balls sunk in the ground
		const x = p.getX(i) * cos + p.getZ(i) * sin, z = p.getZ(i) * cos - p.getX(i) * sin, y = above * ct - z * st, near = z * ct + above * st;
		at.set([x, y, near], i * 3);
		left = Math.min(left, x); right = Math.max(right, x); low = Math.min(low, y); high = Math.max(high, y);
	}
	const tall = Math.min(s.tall, ((s.wide ?? 0.5) * aspect * (high - low)) / (right - left)); // in panel heights
	const up = Math.max(12, Math.round((tall * 800) / GAP)), per = up / (high - low), across = Math.ceil((right - left) * per) + 1;
	const depth = new Float32Array(across * (up + 1)).fill(-Infinity), shade = new Float32Array(depth.length), tint = new Float32Array(depth.length);
	for (let i = 0; i < n; i += 3) {
		const [ax, ay, az, bx, by, bz, cx, cy, cz] = at.subarray(i * 3, i * 3 + 9);
		let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
		const len = Math.hypot(nx, ny, nz) || 1, flip = nz < 0 ? -1 : 1;
		nx *= flip / len; ny *= flip / len; nz *= flip / len;
		const ink = c.getX(i) * 0.3 + c.getY(i) * 0.6 + c.getZ(i) * 0.1;
		const light = Math.min(1, 0.1 + 1.05 * Math.max(0, nx * -0.6 + ny * 0.45 + nz * 0.66)) * (0.1 + 0.9 * Math.sqrt(ink));
		const px = [ax, bx, cx].map((v) => (v - left) * per), py = [ay, by, cy].map((v) => (v - low) * per), area = (px[1] - px[0]) * (py[2] - py[0]) - (px[2] - px[0]) * (py[1] - py[0]);
		if (!area) continue;
		// A little slack, so thin rails and cables still land on a dot
		const slack = 0.35 * Math.max(...px.map((_, k) => Math.hypot(px[k] - px[(k + 1) % 3], py[k] - py[(k + 1) % 3]))) / Math.abs(area);
		for (let y = Math.max(0, Math.floor(Math.min(...py))); y <= Math.min(up, Math.ceil(Math.max(...py))); y++) for (let x = Math.max(0, Math.floor(Math.min(...px))); x <= Math.min(across - 1, Math.ceil(Math.max(...px))); x++) {
			const u = ((x - px[0]) * (py[2] - py[0]) - (px[2] - px[0]) * (y - py[0])) / area, v = ((px[1] - px[0]) * (y - py[0]) - (x - px[0]) * (py[1] - py[0])) / area;
			if (u < -slack || v < -slack || u + v > 1 + slack) continue;
			const k = y * across + x, d = az + u * (bz - az) + v * (cz - az);
			if (d > depth[k]) { depth[k] = d; shade[k] = light; tint[k] = ink; }
		}
	}
	const dots: number[] = [], spans: number[] = [], mid = across / 2;
	for (let y = 0; y <= up; y++) for (let x = 0, from = -1; x <= across; x++) {
		const k = y * across + x, there = x < across && depth[k] > -Infinity;
		if (there && from < 0) from = x;
		if (!there && from >= 0) { spans.push(y, Math.round(from - mid), Math.round(x - mid)); from = -1; }
		if (!there) continue;
		const edge = [k - 1, k - across].some((o, j) => (j ? y > 0 : x > 0) && (Math.abs((depth[o] > -Infinity ? depth[o] : -9) - depth[k]) > 0.09 || Math.abs(tint[o] - tint[k]) > 0.2)) || x === across - 1 || depth[k + 1] === -Infinity || y === up || depth[k + across] === -Infinity;
		dots.push(x - mid, y, edge ? 2 : shade[k]);
	}
	return { x: s.x, row: s.row, cell: tall / up / meterAt(s.row), dots: new Float32Array(dots), spans: new Int16Array(spans) };
}
