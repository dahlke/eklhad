import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Town } from "./planet";
import type { Palette } from "./themes";

/* A small model of the thing each favorite city is known for, built from simple shapes. Every
   one is about 1 tall and faces south (+z). It stands on the globe, and again in the city. */

type Geo = THREE.BufferGeometry;
type XYZ = [number, number, number];
const STONE = "#d8c49a", WHITE = "#f7f5ef", RED = "#cc3a2b", ORANGE = "#e2582a", IRON = "#97693c", GOLD = "#e3a826", GREEN = "#4f9a6d", TEAL = "#5aa893",
	GRAY = "#94a0ad", BLUE = "#2f7fc1", BRICK = "#bd6245", DARK = "#36404c", SNOW = "#ffffff", ROCK = "#7f8794", PINK = "#e08a74", WOOD = "#7a5233", ICE = "#a9ddf2";

const paint = (g: Geo, color: string, x = 0, y = 0, z = 0) => {
	const c = new THREE.Color(color), n = g.attributes.position.count;
	g.translate(x, y, z).deleteAttribute("uv");
	g.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => [c.r, c.g, c.b][i % 3]), 3));
	return g.index ? g.toNonIndexed() : g;
};
// x, y, z is the middle of the bottom, except for balls, where it is the center
export const box = (w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0) => paint(new THREE.BoxGeometry(w, h, d), color, x, y + h / 2, z);
export const tube = (bottom: number, top: number, h: number, color: string, x = 0, y = 0, z = 0, sides = 20) => {
	const g = new THREE.CylinderGeometry(top, bottom, h, sides);
	return paint(sides === 4 ? g.rotateY(Math.PI / 4) : g, color, x, y + h / 2, z);
};
export const ball = (r: number, color: string, x = 0, y = 0, z = 0, tall = 1, long = 1) => paint(new THREE.SphereGeometry(r, 20, 14).scale(1, tall, long), color, x, y, z);
export const arch = (r: number, thick: number, color: string, x = 0, y = 0, z = 0, tall = 1) => paint(new THREE.TorusGeometry(r, thick, 8, 20, Math.PI).scale(1, tall, 1), color, x, y, z);
export const rod = (from: XYZ, to: XYZ, r0: number, color: string, r1 = r0) => {
	const a = new THREE.Vector3(...from), d = new THREE.Vector3(...to).sub(a), g = new THREE.CylinderGeometry(r1, r0, d.length(), 10);
	g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
	return paint(g, color, ...a.addScaledVector(d, 0.5).toArray() as XYZ);
};
const rough = (g: Geo, by: number) => { // the same nudge for the same spot, so nothing splits
	const p = g.attributes.position;
	for (let i = 0; i < p.count; i++) {
		const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)], n = Math.sin(Math.round(x * 99) * 12.9 + Math.round(y * 99) * 78.2 + Math.round(z * 99) * 37.7) * 43758.5;
		p.setXYZ(i, x + (n % 1) * by, y, z + ((n * 7) % 1) * by);
	}
	g.computeVertexNormals();
	return g;
};
export const times = (n: number, f: (i: number) => Geo | Geo[]) => Array.from({ length: n }, (_, i) => f(i)).flat();
export const pair = (f: (side: number) => Geo | Geo[]) => [-1, 1].flatMap(f);
export const corners = (f: (x: number, z: number) => Geo | Geo[]) => pair((x) => pair((z) => f(x, z)));
export const around = (n: number, r: number, f: (x: number, z: number, i: number) => Geo | Geo[]) => times(n, (i) => f(Math.cos((i / n) * 2 * Math.PI) * r, Math.sin((i / n) * 2 * Math.PI) * r, i));

export const lattice = (main: string, other: string) => [
	...corners((x, z) => [rod([x * 0.27, 0, z * 0.27], [x * 0.12, 0.34, z * 0.12], 0.045, main, 0.03), rod([x * 0.12, 0.34, z * 0.12], [x * 0.02, 0.86, z * 0.02], 0.03, other, 0.015)]),
	box(0.38, 0.03, 0.38, main, 0, 0.2), box(0.28, 0.035, 0.28, main, 0, 0.34), box(0.12, 0.04, 0.12, main, 0, 0.62), rod([0, 0.6, 0], [0, 1.02, 0], 0.03, main, 0.006),
	...pair((s) => [arch(0.17, 0.015, main, 0, 0.03, s * 0.25), paint(new THREE.TorusGeometry(0.17, 0.015, 8, 20, Math.PI).rotateY(Math.PI / 2), main, s * 0.25, 0.03, 0)]),
];
// Towers `span` from the middle, ends `end` from it, and n hangers on each side of the middle
export const suspension = (color: string, span = 0.48, end = 0.95, n = 6) => [
	box(end * 2, 0.035, 0.12, color, 0, 0.24),
	...pair((s) => [
		...pair((z) => box(0.06, 0.8, 0.04, color, s * span, 0, z * 0.06)), ...times(3, (i) => box(0.05, 0.04, 0.12, color, s * span, 0.42 + i * 0.16)), box(0.16, 0.12, 0.22, STONE, s * span),
		...pair((z) => [rod([s * span, 0.8, z * 0.06], [s * end, 0.27, z * 0.06], 0.012, color), ...times(n, (i) => {
			const sag = (k: number) => 0.3 + 0.5 * (k / n) ** 2, step = span / n;
			return [rod([s * i * step, sag(i), z * 0.06], [s * (i + 1) * step, sag(i + 1), z * 0.06], 0.012, color), rod([s * i * step, 0.26, z * 0.06], [s * i * step, sag(i), z * 0.06], 0.005, color)];
		})]),
	]),
];
export const gate = (color: string, trim: string) => [...pair((s) => box(0.24, 0.62, 0.26, color, s * 0.27)), arch(0.15, 0.03, trim, 0, 0.45, 0.12), box(0.78, 0.2, 0.26, color, 0, 0.6), box(0.86, 0.05, 0.32, trim, 0, 0.8), box(0.6, 0.12, 0.2, color, 0, 0.85)];
export const onion = (r: number, color: string, x: number, y: number, z = 0) => [ball(r, color, x, y, z, 1.05), tube(r * 0.62, 0, r * 1.3, color, x, y + r * 0.72, z), rod([x, y + r * 1.8, z], [x, y + r * 2.5, z], r * 0.08, GOLD)];
export const dome = (r: number, color: string, x: number, y: number, z = 0, tall = 1) => [ball(r, color, x, y, z, tall), tube(r * 0.12, r * 0.1, r * 0.3, WHITE, x, y + r * tall * 0.96, z), tube(r * 0.12, 0, r * 0.2, GOLD, x, y + r * tall * 0.96 + r * 0.3, z)];
const palm = (x: number, z: number, h: number) => [rod([x, 0, z], [x + 0.03, h, z], 0.018, WOOD, 0.012), ...around(7, 0.13, (a, b) => rod([x + 0.03, h, z], [x + 0.03 + a, h - 0.05, z + b], 0.022, GREEN, 0.002))];
export const peak = (r: number, h: number, color: string, x = 0, z = 0, sides = 7) => [paint(rough(new THREE.ConeGeometry(r, h, sides, 5), r * 0.09), color, x, h / 2, z), paint(rough(new THREE.ConeGeometry(r * 0.42, h * 0.4, sides, 2), r * 0.05), SNOW, x, h * 0.815, z)];
const hill = (r: number, h: number, color: string, y = 0) => ball(r, color, 0, y, 0, h / r);
export const columns = (n: number, wide: number, z: number, h: number, color: string, y = 0) => times(n, (i) => tube(0.03, 0.026, h, color, (i / (n - 1) - 0.5) * wide, y, z, 10));

// Letters as strokes on a grid 2 wide and 2 tall
const LETTERS: Record<string, number[][]> = { H: [[0, 0, 0, 2], [2, 0, 2, 2], [0, 1, 2, 1]], O: [[0, 0, 0, 2], [2, 0, 2, 2], [0, 0, 2, 0], [0, 2, 2, 2]], L: [[0, 0, 0, 2], [0, 0, 2, 0]], Y: [[0, 2, 1, 1], [2, 2, 1, 1], [1, 0, 1, 1]], W: [[0, 2, 0.5, 0], [0.5, 0, 1, 1.4], [1, 1.4, 1.5, 0], [1.5, 0, 2, 2]], D: [[0, 0, 0, 2], [0, 2, 1.4, 2], [0, 0, 1.4, 0], [1.4, 0, 2, 0.6], [2, 0.6, 2, 1.4], [2, 1.4, 1.4, 2]] };

interface Model {
	at: [number, number]; // where the real one is
	turn?: number; // which way the real one faces, in degrees clockwise from south
	wild?: true; // the real landscape is the landmark, so this is only drawn on the globe
	make: () => Geo[];
	real?: { tall: number; make: () => Geo[] }; // drawn life size in its city, `tall` meters to a unit
}
const MODELS: Record<string, Model> = {
	"San Francisco": { at: [37.8199, -122.4786], turn: 83, make: () => suspension(ORANGE), real: { tall: 284, make: () => suspension(ORANGE, 2.25, 3.46, 16) } },
	"Sacramento": { at: [38.5806, -121.5083], turn: 10, make: () => [box(1.5, 0.05, 0.2, GOLD, 0, 0.18), box(0.6, 0.05, 0.2, GOLD, 0, 0.72), ...pair((s) => [box(0.16, 0.9, 0.22, GOLD, s * 0.34), box(0.1, 0.12, 0.14, WHITE, s * 0.34, 0.9), rod([s * 0.34, 0.8, 0], [s * 0.75, 0.22, 0], 0.014, GOLD)])] },
	"Los Angeles": { at: [34.1341, -118.3217], make: () => [
		hill(0.85, 0.42, GREEN), ...pair((s) => palm(s * 0.72, 0.3, s > 0 ? 0.85 : 0.7)),
		..."HOLLYWOOD".split("").flatMap((l, i) => LETTERS[l].map(([a, b, c, d]) => { const x = -0.76 + i * 0.175; return rod([x + a * 0.06, 0.42 + b * 0.13, 0.12], [x + c * 0.06, 0.42 + d * 0.13, 0.12], 0.021, SNOW); }))] },
	"Las Vegas": { at: [36.0955, -115.1761], turn: -90, make: () => [tube(0.72, 0, 0.8, DARK, 0, 0, 0, 4), tube(0.11, 0, 0.125, GOLD, 0, 0.685, 0, 4), box(0.16, 0.2, 0.42, GOLD, 0, 0, 0.72), ball(0.1, GOLD, 0, 0.28, 0.86), box(0.26, 0.2, 0.06, BLUE, 0, 0.18, 0.8)] },
	"Seattle": { at: [47.6205, -122.3493], make: () => [...around(3, 0.17, (x, z) => [rod([x, 0, z], [x * 0.25, 0.5, z * 0.25], 0.03, WHITE), rod([x * 0.25, 0.5, z * 0.25], [x * 0.7, 0.78, z * 0.7], 0.028, WHITE)]), tube(0.12, 0.26, 0.05, WHITE, 0, 0.76), tube(0.26, 0.2, 0.05, ORANGE, 0, 0.81), tube(0.18, 0.03, 0.07, WHITE, 0, 0.86), rod([0, 0.92, 0], [0, 1.1, 0], 0.015, WHITE, 0.004)] },
	"Chicago": { at: [41.8789, -87.6359], make: () => [box(0.36, 0.5, 0.36, DARK), box(0.36, 0.18, 0.24, DARK, 0, 0.5), box(0.24, 0.14, 0.24, DARK, 0, 0.68), box(0.12, 0.1, 0.24, DARK, 0, 0.8), ...times(4, (i) => box(0.375, 0.012, 0.375, GRAY, 0, 0.1 + i * 0.12)), ...pair((s) => rod([0, 0.88, s * 0.07], [0, 1.15, s * 0.07], 0.014, WHITE, 0.006))] },
	"New York": { at: [40.6893, -74.0445], turn: -30, make: () => [
		tube(0.3, 0.26, 0.08, STONE, 0, 0, 0, 8), box(0.26, 0.24, 0.26, STONE, 0, 0.08), tube(0.13, 0.075, 0.38, TEAL, 0, 0.32), ball(0.055, TEAL, 0, 0.76), ...around(7, 0.12, (x, y) => (y > -0.02 ? rod([0, 0.79, 0], [x, 0.79 + y, 0], 0.01, TEAL, 0.002) : [])),
		rod([-0.06, 0.66, 0], [-0.14, 0.94, 0], 0.03, TEAL, 0.02), tube(0.02, 0.035, 0.05, TEAL, -0.14, 0.93), ball(0.04, GOLD, -0.14, 1.01, 0, 1.4), box(0.08, 0.12, 0.03, TEAL, 0.1, 0.52, 0.08)] },
	"New Orleans": { at: [29.9549, -90.0624], make: () => [box(1.1, 0.12, 0.34, WHITE), box(0.86, 0.14, 0.28, WHITE, 0.02, 0.14), box(0.62, 0.12, 0.22, WHITE, 0.04, 0.3), box(1.12, 0.025, 0.36, RED, 0, 0.12), box(0.9, 0.025, 0.32, RED, 0.02, 0.28), box(0.66, 0.025, 0.26, RED, 0.04, 0.42), ...pair((s) => [tube(0.035, 0.035, 0.42, DARK, 0.26, 0.42, s * 0.08), tube(0.035, 0.055, 0.05, GOLD, 0.26, 0.84, s * 0.08)]), paint(new THREE.CylinderGeometry(0.2, 0.2, 0.3, 10).rotateX(Math.PI / 2), RED, -0.66, 0.16, 0)] },
	"Boston": { at: [42.3725, -71.0565], make: () => [ball(0.5, WOOD, 0, 0.12, 0, 0.3, 0.32), box(0.86, 0.05, 0.2, STONE, 0, 0.18), rod([0.42, 0.2, 0], [0.72, 0.34, 0], 0.015, WOOD), ...[-0.28, 0, 0.28].flatMap((x, i) => [rod([x, 0.1, 0], [x, 0.92 + (i === 1 ? 0.12 : 0), 0], 0.014, WOOD), ...times(3, (j) => box(0.03, 0.17, 0.34 - j * 0.08, WHITE, x, 0.32 + j * 0.2))])] },
	"Washington": { at: [38.8899, -77.0091], turn: 90, make: () => [box(1.3, 0.24, 0.3, WHITE), box(0.5, 0.28, 0.42, WHITE), ...columns(7, 0.44, 0.24, 0.22, WHITE, 0.02), box(0.52, 0.05, 0.1, WHITE, 0, 0.24, 0.24), tube(0.21, 0.21, 0.2, WHITE, 0, 0.28), ...around(12, 0.22, (x, z) => tube(0.014, 0.014, 0.18, GRAY, x, 0.29, z, 6)), ball(0.2, WHITE, 0, 0.48, 0, 1.15), tube(0.05, 0.04, 0.12, WHITE, 0, 0.7), rod([0, 0.8, 0], [0, 0.94, 0], 0.02, TEAL, 0.012)] },
	"Toronto": { at: [43.6426, -79.3871], make: () => [...around(3, 0.1, (x, z) => rod([x, 0, z], [0, 0.6, 0], 0.045, GRAY, 0.02)), tube(0.05, 0.035, 0.68, GRAY), tube(0.06, 0.13, 0.05, WHITE, 0, 0.62), tube(0.13, 0.1, 0.06, RED, 0, 0.67), rod([0, 0.7, 0], [0, 1.15, 0], 0.025, WHITE, 0.005), tube(0.045, 0.045, 0.03, GRAY, 0, 0.86)] },
	"Vancouver": { at: [49.2995, -123.1208], make: () => [...[RED, DARK, TEAL, RED].flatMap((c, i) => [tube(0.13, 0.13, 0.21, i % 2 ? WOOD : c, 0, i * 0.22), box(0.2, 0.1, 0.06, c === RED ? WHITE : c, 0, i * 0.22 + 0.06, 0.12), ...pair((s) => ball(0.032, i % 2 ? WHITE : DARK, s * 0.06, i * 0.22 + 0.16, 0.12))]), ...pair((s) => rod([0, 0.76, 0], [s * 0.44, 0.86, 0], 0.07, TEAL, 0.02)), rod([0, 0.8, 0.1], [0, 0.77, 0.28], 0.04, GOLD, 0.005), tube(0.12, 0.02, 0.14, DARK, 0, 0.88)] },
	"Yosemite National Park": { at: [37.746, -119.5333], wild: true, make: () => [paint(new THREE.SphereGeometry(0.62, 22, 16, 0, Math.PI, 0, Math.PI / 2).scale(1, 1.4, 0.95).rotateY(-0.5), GRAY), paint(new THREE.CircleGeometry(0.62, 22, 0, Math.PI).scale(1, 1.4, 1).rotateY(-0.5), "#c3c9d1"), paint(new THREE.CircleGeometry(0.62, 22, 0, Math.PI).scale(1, 1.4, 1).rotateY(Math.PI - 0.5), "#c3c9d1"), ...times(9, (i) => tube(0.07, 0, 0.24, GREEN, -0.6 + i * 0.15, 0, 0.35 + (i % 3) * 0.12, 8))] },
	"Grand Canyon National Park": { at: [36.1, -112.1], wild: true, make: () => pair((s) => ["#a84c32", "#cf7a4a", "#a84c32", "#e0a06a", "#c4623f"].map((c, i) => box(0.62 - i * 0.09, 0.13, 0.9 - i * 0.06, c, s * (0.44 + i * 0.045), i * 0.13))).concat(box(0.24, 0.03, 0.92, BLUE)) },
	"Arches National Park": { at: [38.7436, -109.4993], make: () => [arch(0.36, 0.13, "#c8653a", 0, 0.28, 0, 1.45), tube(0.2, 0.13, 0.32, "#b5532f", -0.36), tube(0.24, 0.13, 0.32, "#b5532f", 0.36), tube(0.75, 0.6, 0.06, "#d98a58", 0, -0.02)] },
	"Joshua Tree": { at: [34.012, -116.168], make: () => [rod([0, 0, 0], [0, 0.45, 0], 0.07, WOOD, 0.055), ...([[-0.32, 0.78, 0.05], [0.28, 0.72, 0.1], [0.05, 0.95, -0.05], [-0.12, 0.7, -0.25], [0.42, 0.98, -0.1]] as XYZ[]).flatMap((p) => [rod([0, 0.42, 0], p, 0.05, WOOD, 0.035), ball(0.11, GREEN, ...p), ...around(9, 0.17, (x, y) => rod(p, [p[0] + x, p[1] + y, p[2] + 0.05], 0.025, GREEN, 0.002))])] },
	"Haleakala": { at: [20.7101, -156.253], wild: true, make: () => [tube(0.85, 0.26, 0.5, "#8a4a38", 0, 0, 0, 14), tube(0.7, 0.45, 0.2, GREEN, 0, 0.0, 0, 14), tube(0.2, 0.24, 0.02, DARK, 0, 0.49), ball(0.2, GOLD, 0, 0.84), ...around(10, 0.32, (x, y) => rod([x * 0.75, 0.84 + y * 0.75, 0], [x, 0.84 + y, 0], 0.022, GOLD, 0.004))] },
	"Havana": { at: [23.1505, -82.3567], make: () => [hill(0.5, 0.18, ROCK), box(0.7, 0.2, 0.36, STONE, 0, 0.08), tube(0.12, 0.08, 0.6, WHITE, 0.12, 0.26), tube(0.11, 0.11, 0.03, STONE, 0.12, 0.86), tube(0.06, 0.06, 0.1, GOLD, 0.12, 0.89), tube(0.08, 0, 0.09, RED, 0.12, 0.99)] },
	"Rio de Janeiro": { at: [-22.9519, -43.2105], turn: -95, make: () => [paint(rough(new THREE.ConeGeometry(0.42, 0.5, 9, 4), 0.03), GREEN, 0, 0.2), box(0.13, 0.08, 0.13, STONE, 0, 0.4), tube(0.085, 0.055, 0.42, WHITE, 0, 0.47), box(0.66, 0.07, 0.07, WHITE, 0, 0.78), ball(0.05, WHITE, 0, 0.94, 0, 1.25)] },
	"Buenos Aires": { at: [-34.6037, -58.3816], make: () => [box(0.34, 0.08, 0.34, STONE), tube(0.15, 0.1, 0.8, WHITE, 0, 0.08, 0, 4), tube(0.1, 0, 0.12, WHITE, 0, 0.88, 0, 4)] },
	"Cusco": { at: [-13.1631, -72.545], make: () => [...times(5, (i) => [box(1.1 - i * 0.19, 0.11, 0.8 - i * 0.13, i % 2 ? ROCK : STONE, 0, i * 0.12, 0), box(1.1 - i * 0.19, 0.015, 0.8 - i * 0.13, GREEN, 0, 0.11 + i * 0.12, 0)]), box(0.24, 0.16, 0.18, STONE, 0, 0.6), box(0.08, 0.11, 0.01, DARK, 0, 0.6, 0.092), tube(0.22, 0, 0.18, GOLD, 0, 0.76, 0, 4)] },
	"London": { at: [51.5007, -0.1246], turn: -90, make: () => [box(0.8, 0.26, 0.2, STONE, -0.42), ...times(6, (i) => tube(0.025, 0, 0.08, STONE, -0.78 + i * 0.12, 0.26, 0.08, 4)), box(0.2, 0.66, 0.2, STONE), box(0.24, 0.2, 0.24, STONE, 0, 0.6), ...pair((s) => paint(new THREE.CylinderGeometry(0.085, 0.085, 0.01, 24).rotateX(Math.PI / 2), WHITE, 0, 0.7, s * 0.123)), box(0.012, 0.07, 0.01, DARK, 0, 0.7, 0.132), box(0.05, 0.012, 0.01, DARK, 0.02, 0.695, 0.132), tube(0.17, 0.04, 0.2, "#4b5f59", 0, 0.8, 0, 4), rod([0, 0.98, 0], [0, 1.12, 0], 0.014, GOLD, 0.004)] },
	"Edinburgh": { at: [55.9486, -3.1999], make: () => [paint(rough(new THREE.CylinderGeometry(0.46, 0.66, 0.42, 9, 3), 0.05), ROCK, 0, 0.21), box(0.76, 0.2, 0.3, STONE, 0, 0.42), box(0.22, 0.36, 0.24, STONE, -0.2, 0.42), tube(0.13, 0.13, 0.32, STONE, 0.22, 0.42), ...around(7, 0.12, (x, z) => box(0.04, 0.05, 0.04, STONE, 0.22 + x, 0.74, z)), ...pair((s) => tube(0.05, 0, 0.12, DARK, -0.2 + s * 0.08, 0.78, 0.08)), rod([-0.2, 0.78, 0], [-0.2, 1.05, 0], 0.01, DARK), box(0.16, 0.09, 0.01, BLUE, -0.12, 0.95)] },
	"Dublin": { at: [53.3419, -6.2867], make: () => [tube(0.2, 0.27, 0.72, "#1d1412", 0, 0, 0, 28), tube(0.27, 0.285, 0.15, "#f3e3c0", 0, 0.72, 0, 28), ball(0.27, "#f3e3c0", 0, 0.87, 0, 0.2), tube(0.215, 0.215, 0.04, GRAY, 0, -0.01, 0, 28), box(0.13, 0.16, 0.02, GOLD, 0, 0.34, 0.24)] },
	"Paris": { at: [48.8584, 2.2945], make: () => lattice(IRON, IRON) },
	"Amsterdam": { at: [52.3667, 4.9267], make: () => [tube(0.24, 0.24, 0.16, BRICK, 0, 0, 0, 8), tube(0.23, 0.13, 0.46, "#5b6b52", 0, 0.16, 0, 8), tube(0.3, 0.3, 0.02, WHITE, 0, 0.26, 0, 8), ball(0.135, WOOD, 0, 0.64), ...[0.6, 2.17, 3.74, 5.31].map((a) => rod([0, 0.66, 0.16], [Math.cos(a) * 0.46, 0.66 + Math.sin(a) * 0.46, 0.16], 0.014, WOOD)), ...[0.6, 2.17, 3.74, 5.31].map((a) => paint(new THREE.BoxGeometry(0.34, 0.1, 0.01).translate(0.28, 0.05, 0).rotateZ(a), WHITE, 0, 0.66, 0.17))] },
	"Copenhagen": { at: [55.6798, 12.5912], make: () => [RED, GOLD, BLUE, "#e98b5a", TEAL].flatMap((c, i) => { const h = [0.62, 0.74, 0.58, 0.7, 0.64][i], x = -0.48 + i * 0.24; return [box(0.23, h, 0.3, c, x), paint(new THREE.CylinderGeometry(0.165, 0.165, 0.3, 3).rotateX(-Math.PI / 2).scale(0.8, 0.9, 1), BRICK, x, h + 0.07, 0), ...times(6, (j) => box(0.045, 0.08, 0.01, WHITE, x + (j % 2 ? 0.05 : -0.05), 0.12 + Math.floor(j / 2) * 0.17, 0.152))]; }) },
	"Munich": { at: [48.1386, 11.5736], turn: 90, make: () => [box(0.44, 0.34, 0.7, BRICK, 0, 0, -0.3), paint(new THREE.CylinderGeometry(0.3, 0.3, 0.7, 3).rotateX(-Math.PI / 2).scale(0.9, 0.8, 1), "#a8452f", 0, 0.44, -0.3), ...pair((s) => [box(0.2, 0.76, 0.2, BRICK, s * 0.17, 0, 0.12), tube(0.09, 0.09, 0.05, BRICK, s * 0.17, 0.76, 0.12), ball(0.1, TEAL, s * 0.17, 0.86, 0.12, 1.05), rod([s * 0.17, 0.94, 0.12], [s * 0.17, 1.06, 0.12], 0.012, GOLD)])] },
	"Madrid": { at: [40.42, -3.6888], turn: 90, make: () => [box(1.3, 0.5, 0.2, STONE), ...[-0.48, -0.24, 0, 0.24, 0.48].flatMap((x) => [box(0.12, 0.26, 0.21, DARK, x), paint(new THREE.CylinderGeometry(0.06, 0.06, 0.21, 16).rotateX(Math.PI / 2), DARK, x, 0.26, 0)]), box(1.36, 0.05, 0.26, WHITE, 0, 0.5), box(0.4, 0.2, 0.2, STONE, 0, 0.55), box(0.46, 0.05, 0.24, WHITE, 0, 0.75), ...pair((s) => ball(0.05, WHITE, s * 0.5, 0.6))] },
	"Barcelona": { at: [41.4036, 2.1744], make: () => [box(0.7, 0.26, 0.5, STONE), ...([[-0.24, 0.72, 0.2], [-0.09, 0.86, 0.2], [0.09, 0.86, 0.2], [0.24, 0.72, 0.2], [-0.2, 0.7, -0.18], [0.2, 0.7, -0.18]] as XYZ[]).flatMap(([x, h, z]) => [tube(0.075, 0.05, h * 0.6, STONE, x, 0, z), tube(0.05, 0.012, h * 0.4, "#c9a96f", x, h * 0.6, z), ball(0.024, RED, x, h, z)]), tube(0.13, 0.02, 0.95, "#e6d3ac", 0, 0.1, 0), ball(0.035, GOLD, 0, 1.07)] },
	"Lisbon": { at: [38.7139, -9.1334], make: () => [box(0.95, 0.24, 0.36, GOLD, 0, 0.12), box(0.95, 0.24, 0.36, WHITE, 0, 0.36), ...times(5, (i) => box(0.13, 0.17, 0.37, DARK, -0.36 + i * 0.18, 0.39)), box(1.02, 0.05, 0.4, GOLD, 0, 0.6), box(0.6, 0.05, 0.26, WHITE, 0, 0.65), ...corners((x, z) => paint(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 14).rotateX(Math.PI / 2), DARK, x * 0.26, 0.08, z * 0.15)), rod([0, 0.68, 0], [0.24, 0.96, 0], 0.012, DARK), box(1.4, 0.03, 0.3, GRAY)] },
	"Rome": { at: [41.8902, 12.4922], make: () => [...times(3, (i) => paint(new THREE.CylinderGeometry(0.62, 0.62, 0.17, 40, 1, true).scale(1, 1, 0.82), STONE, 0, 0.085 + i * 0.18, 0)), ...times(3, (i) => around(22, 1, (x, z) => box(0.085, 0.11, 0.05, "#7d6340", x * 0.61, 0.02 + i * 0.18, z * 0.5))), ...times(4, (i) => paint(new THREE.TorusGeometry(0.62, 0.022, 6, 40).rotateX(Math.PI / 2).scale(1, 1, 0.82), WHITE, 0, i * 0.18, 0)), paint(new THREE.CylinderGeometry(0.62, 0.62, 0.2, 24, 1, true, Math.PI * 0.55, Math.PI * 1.1).scale(1, 1, 0.82), STONE, 0, 0.64, 0), paint(new THREE.CylinderGeometry(0.58, 0.36, 0.44, 40, 1, true).scale(1, 1, 0.82), "#c2a878", 0, 0.26, 0)] },
	"Florence": { at: [43.7731, 11.256], turn: 90, make: () => [box(0.4, 0.34, 0.8, WHITE, 0, 0, 0.18), box(0.42, 0.06, 0.82, "#b5532f", 0, 0.34, 0.18), tube(0.3, 0.3, 0.42, WHITE, 0, 0, -0.32, 8), ball(0.3, "#c4552d", 0, 0.44, -0.32, 1.15), ...around(8, 0.27, (x, z) => rod([x, 0.5, z - 0.32], [0, 0.79, -0.32], 0.012, WHITE)), tube(0.05, 0.05, 0.1, WHITE, 0, 0.76, -0.32), tube(0.06, 0, 0.1, WHITE, 0, 0.86, -0.32), box(0.15, 0.72, 0.15, WHITE, 0.34, 0, 0.46), box(0.17, 0.03, 0.17, GREEN, 0.34, 0.72, 0.46)] },
	"Venice": { at: [45.434, 12.339], make: () => [box(0.2, 0.62, 0.2, BRICK, -0.1), box(0.22, 0.12, 0.22, WHITE, -0.1, 0.62), box(0.2, 0.06, 0.2, BRICK, -0.1, 0.74), tube(0.15, 0, 0.26, GREEN, -0.1, 0.8, 0, 4), ball(0.025, GOLD, -0.1, 1.08), ball(0.42, DARK, 0.25, 0.06, 0.42, 0.13, 0.2), rod([0.6, 0.06, 0.42], [0.7, 0.26, 0.42], 0.02, GOLD), rod([0.1, 0.05, 0.42], [0.1, 0.3, 0.42], 0.035, WHITE), ball(0.045, STONE, 0.1, 0.34, 0.42), box(1.2, 0.02, 0.5, BLUE, 0.1, 0, 0.42)] },
	"Dubrovnik": { at: [42.6428, 18.1085], make: () => [tube(0.3, 0.26, 0.56, STONE, -0.24), tube(0.3, 0.3, 0.06, STONE, -0.24, 0.56), ...around(10, 0.27, (x, z) => box(0.07, 0.07, 0.07, STONE, x - 0.24, 0.62, z)), tube(0.15, 0.15, 0.2, STONE, -0.24, 0.6), box(0.9, 0.32, 0.14, STONE, 0.3, 0, 0.05), ...times(3, (i) => [box(0.2, 0.36, 0.18, WHITE, 0.12 + i * 0.26, 0, -0.16), tube(0.18, 0, 0.14, "#d0572f", 0.12 + i * 0.26, 0.36, -0.16, 4)])] },
	"Athens": { at: [37.9715, 23.7267], make: () => [...times(3, (i) => box(1.24 - i * 0.06, 0.04, 0.72 - i * 0.06, STONE, 0, i * 0.04)), ...pair((s) => columns(8, 1, s * 0.26, 0.4, WHITE, 0.12)), ...pair((s) => times(3, (i) => tube(0.03, 0.026, 0.4, WHITE, s * 0.5, 0.12, -0.13 + i * 0.13, 10))), box(1.12, 0.08, 0.6, STONE, 0, 0.52), paint(new THREE.CylinderGeometry(0.62, 0.62, 0.58, 3).rotateX(-Math.PI / 2).scale(1.05, 0.22, 1), STONE, 0, 0.67, 0)] },
	"Santorini": { at: [36.4618, 25.3753], make: () => [box(0.9, 0.2, 0.6, WHITE), box(0.42, 0.24, 0.42, WHITE, -0.16, 0.2), ...dome(0.21, BLUE, -0.16, 0.44), box(0.3, 0.16, 0.34, WHITE, 0.28, 0.2), ball(0.14, BLUE, 0.28, 0.36), box(0.2, 0.3, 0.06, WHITE, 0.3, 0.36, 0.2), arch(0.06, 0.02, WHITE, 0.3, 0.64, 0.2), box(0.1, 0.16, 0.01, BLUE, -0.16, 0.2, 0.213)] },
	"Istanbul": { at: [41.0086, 28.9802], make: () => [box(0.66, 0.3, 0.6, "#d99a7c"), ...pair((s) => ball(0.21, GRAY, s * 0.2, 0.32, 0.08)), tube(0.24, 0.24, 0.12, "#d99a7c", 0, 0.3), ...dome(0.25, GRAY, 0, 0.44), ...corners((x, z) => [tube(0.035, 0.028, 0.78, WHITE, x * 0.46, 0, z * 0.36, 10), tube(0.05, 0.05, 0.025, WHITE, x * 0.46, 0.6, z * 0.36, 10), tube(0.034, 0, 0.18, GRAY, x * 0.46, 0.78, z * 0.36, 10)])] },
	"Saint Petersburg": { at: [59.9401, 30.3289], make: () => [box(0.5, 0.4, 0.44, BRICK), tube(0.12, 0.08, 0.34, WHITE, 0, 0.4), ...onion(0.12, GOLD, 0, 0.8), ...([[-0.2, 0.52, 0.14, BLUE], [0.2, 0.56, 0.14, GREEN], [-0.2, 0.6, -0.14, GOLD], [0.2, 0.5, -0.14, RED]] as [number, number, number, string][]).flatMap(([x, y, z, c]) => [tube(0.07, 0.06, 0.2, WHITE, x, 0.38, z), ...onion(0.095, c, x, y + 0.08, z)])] },
	"Zermatt": { at: [45.9764, 7.6586], wild: true, make: () => peak(0.6, 1.1, ROCK, 0, 0, 4) },
	"Reykjavík": { at: [64.1417, -21.9266], turn: 135, make: () => [box(0.2, 0.4, 0.8, WHITE, 0, 0, -0.42), box(0.17, 0.86, 0.17, WHITE), tube(0.12, 0.01, 0.16, WHITE, 0, 0.86, 0, 4), ...times(8, (i) => pair((s) => box(0.055, 0.72 - i * 0.085, 0.1, i % 2 ? "#dfe3e8" : WHITE, s * (0.11 + i * 0.055), 0, 0.02 - i * 0.012))), box(0.07, 0.16, 0.01, DARK, 0, 0, 0.09)] },
	"Jökulsárlón": { at: [64.0784, -16.2306], make: () => [tube(0.8, 0.8, 0.02, BLUE), ...([[0.36, 0.85, 0, 0], [0.26, 0.55, 0.36, 0.12], [0.22, 0.42, -0.4, 0.18]] as [number, number, number, number][]).map(([r, h, x, z]) => paint(rough(new THREE.CylinderGeometry(r * 0.28, r, h, 6, 3), 0.06), x ? ICE : "#d9f1fb", x, h / 2, z))] },
	"Marrakech": { at: [31.6241, -7.9936], make: () => [box(0.28, 0.66, 0.28, "#d08a5e"), ...times(3, (i) => box(0.09, 0.1, 0.285, "#8f4f32", 0, 0.12 + i * 0.17)), box(0.29, 0.05, 0.29, TEAL, 0, 0.61), ...corners((x, z) => box(0.05, 0.06, 0.05, "#d08a5e", x * 0.115, 0.66, z * 0.115)), box(0.15, 0.17, 0.15, "#d08a5e", 0, 0.66), ball(0.075, "#d08a5e", 0, 0.85), ...times(3, (i) => ball(0.03 - i * 0.006, GOLD, 0, 0.94 + i * 0.05)), ...palm(0.42, 0.1, 0.5)] },
	"Agra": { at: [27.1751, 78.0421], make: () => [box(1.3, 0.09, 0.9, WHITE), box(0.6, 0.32, 0.5, WHITE, 0, 0.09), box(0.2, 0.26, 0.02, GRAY, 0, 0.09, 0.25), ...pair((s) => box(0.09, 0.15, 0.02, GRAY, s * 0.21, 0.11, 0.25)), tube(0.17, 0.17, 0.08, WHITE, 0, 0.41), ...onion(0.2, WHITE, 0, 0.6), ...pair((s) => onion(0.075, WHITE, s * 0.22, 0.48, 0.12)), ...corners((x, z) => [tube(0.035, 0.028, 0.58, WHITE, x * 0.58, 0.09, z * 0.38, 10), ball(0.04, WHITE, x * 0.58, 0.69, z * 0.38)])] },
	"Delhi": { at: [28.6129, 77.2295], turn: 90, make: () => gate("#d9b27c", "#b98450") },
	"Jaipur": { at: [26.9239, 75.8267], turn: -90, make: () => times(5, (r) => times(9 - r * 2, (i) => { const x = (i - (8 - r * 2) / 2) * 0.13, y = r * 0.18; return [box(0.125, 0.18, 0.2, PINK, x, y), box(0.05, 0.09, 0.01, WHITE, x, y + 0.04, 0.103), ball(0.05, "#f0b49f", x, y + 0.17, 0.09)]; })) },
	"Mumbai": { at: [18.922, 72.8347], turn: -50, make: () => [...gate("#d2a44f", "#b58432"), ...corners((x, z) => [tube(0.05, 0.05, 0.96, "#d2a44f", x * 0.4, 0, z * 0.13, 10), ball(0.055, "#b58432", x * 0.4, 0.98, z * 0.13)])] },
	"Kathmandu": { at: [27.7149, 85.2904], make: () => [tube(0.62, 0.56, 0.08, WHITE), ball(0.5, WHITE, 0, 0.1, 0, 0.75), box(0.24, 0.18, 0.24, GOLD, 0, 0.44), ...pair((s) => [box(0.07, 0.03, 0.01, WHITE, s * 0.055, 0.53, 0.122), ball(0.014, BLUE, s * 0.055, 0.545, 0.128)]), ...times(7, (i) => tube(0.12 - i * 0.014, 0.112 - i * 0.014, 0.035, GOLD, 0, 0.63 + i * 0.045, 0)), tube(0.08, 0.08, 0.015, GOLD, 0, 0.96), rod([0, 0.96, 0], [0, 1.08, 0], 0.015, GOLD, 0.003), ...pair((s) => times(6, (i) => box(0.05, 0.05, 0.01, [BLUE, WHITE, RED, GREEN, GOLD, BLUE][i], s * (0.1 + i * 0.09), 0.86 - i * 0.12, 0.05)))] },
	"Bangkok": { at: [13.7437, 100.4889], make: () => [...times(4, (i) => box(0.76 - i * 0.13, 0.1, 0.76 - i * 0.13, i % 2 ? "#d9c9a8" : WHITE, 0, i * 0.1)), tube(0.17, 0.06, 0.45, WHITE, 0, 0.4), ...times(5, (i) => tube(0.165 - i * 0.022, 0.155 - i * 0.022, 0.02, [RED, GREEN, GOLD, TEAL, RED][i], 0, 0.45 + i * 0.08)), tube(0.055, 0.01, 0.22, GOLD, 0, 0.84), ...corners((x, z) => [tube(0.075, 0.02, 0.5, WHITE, x * 0.36, 0, z * 0.36), tube(0.02, 0.003, 0.1, GOLD, x * 0.36, 0.5, z * 0.36)])] },
	"Beijing": { at: [39.8822, 116.4066], make: () => [...times(3, (i) => tube(0.64 - i * 0.08, 0.62 - i * 0.08, 0.06, WHITE, 0, i * 0.06)), ...times(3, (i) => { const r = 0.32 - i * 0.07, y = 0.18 + i * 0.23; return [tube(r, r, 0.13, RED, 0, y), tube(r * 1.35, r * 0.65, 0.1, "#2457a5", 0, y + 0.13)]; }), tube(0.13, 0.02, 0.12, "#2457a5", 0, 0.86), ball(0.045, GOLD, 0, 1.0)] },
	"Shanghai": { at: [31.2419, 121.4953], make: () => [...around(3, 0.24, (x, z) => [rod([x, 0, z], [0, 0.3, 0], 0.03, GRAY), ball(0.05, "#c74368", x, 0.03, z)]), ...around(3, 0.05, (x, z) => tube(0.022, 0.022, 0.72, GRAY, x, 0, z, 10)), ball(0.16, "#c74368", 0, 0.28), ball(0.11, "#c74368", 0, 0.68), ball(0.045, "#c74368", 0, 0.86), rod([0, 0.7, 0], [0, 1.15, 0], 0.018, GRAY, 0.004)] },
	"Seoul": { at: [37.5512, 126.9882], make: () => [hill(0.55, 0.34, GREEN), tube(0.06, 0.045, 0.42, WHITE, 0, 0.28), tube(0.07, 0.13, 0.05, GRAY, 0, 0.64), tube(0.13, 0.13, 0.06, BLUE, 0, 0.69), tube(0.13, 0.06, 0.04, GRAY, 0, 0.75), rod([0, 0.78, 0], [0, 1.15, 0], 0.024, RED, 0.005), ...around(8, 0.42, (x, z) => tube(0.05, 0, 0.14, "#3b7d58", x, 0.18, z, 8))] },
	"Taipei": { at: [25.034, 121.5645], make: () => [tube(0.2, 0.13, 0.24, TEAL, 0, 0, 0, 4), ...times(7, (i) => [tube(0.105, 0.145, 0.085, TEAL, 0, 0.24 + i * 0.09, 0, 4), box(0.21, 0.01, 0.21, WHITE, 0, 0.322 + i * 0.09)]), tube(0.08, 0.05, 0.09, TEAL, 0, 0.87, 0, 4), rod([0, 0.95, 0], [0, 1.15, 0], 0.018, GRAY, 0.004)] },
	"Kyoto": { at: [34.9671, 135.7727], turn: 90, make: () => [...pair((s) => [rod([s * 0.38, 0, 0], [s * 0.33, 0.78, 0], 0.05, ORANGE), tube(0.065, 0.065, 0.09, DARK, s * 0.38)]), box(0.94, 0.07, 0.07, ORANGE, 0, 0.56), box(0.08, 0.16, 0.05, DARK, 0, 0.6), box(1.06, 0.08, 0.1, ORANGE, 0, 0.76), box(1.2, 0.05, 0.15, DARK, 0, 0.84), ...pair((s) => rod([s * 0.56, 0.865, 0], [s * 0.7, 0.92, 0], 0.04, DARK, 0.025))] },
	"Tokyo": { at: [35.6586, 139.7454], make: () => lattice("#ee4a26", WHITE).concat(box(0.16, 0.05, 0.16, WHITE, 0, 0.6)) },
	"Sydney": { at: [-33.8568, 151.2153], turn: 100, make: () => [box(1.2, 0.1, 0.56, STONE), ...pair((z) => ([[-0.42, 0.5], [-0.16, 0.72], [0.12, 0.56], [0.36, 0.4]] as [number, number][]).map(([x, h]) => paint(new THREE.SphereGeometry(h, 18, 12, 0, Math.PI, 0, Math.PI / 2).rotateY(Math.PI / 2).scale(0.75, 1, 0.24 / h), SNOW, x + 0.02, 0.1, z * 0.15)))] },
	"Queenstown": { at: [-45.082, 168.7973], wild: true, make: () => [...peak(0.48, 0.95, ROCK, 0.08, -0.08), ...peak(0.36, 0.66, ROCK, -0.42, 0.06), ...peak(0.3, 0.52, ROCK, 0.5, 0.1), tube(0.85, 0.85, 0.02, BLUE), ...times(6, (i) => tube(0.05, 0, 0.17, GREEN, -0.6 + i * 0.22, 0, 0.42, 8))] },
};

export const merge = (parts: Geo[]) => mergeGeometries(parts);
export const landmarkShape = (name: string) => MODELS[name] && merge(MODELS[name].make());
export const hasModel = (t: Town) => t.name in MODELS;
// How many meters tall to draw one in its city, from this many meters away
export const landmarkSize = (t: Town, away: number) => MODELS[t.name]?.real?.tall ?? THREE.MathUtils.clamp(away * 0.09, 80, 320);
export const landmarkAt = (t: Town) => MODELS[t.name]?.at;
export const landmarkTurn = (t: Town) => MODELS[t.name]?.turn ?? 0;
// Where one stands among the streets, if it does
export const modelSpot = (t: Town) => (MODELS[t.name]?.wild ? undefined : MODELS[t.name]?.at);

const vert = /* glsl */ `
	uniform float uTime, uSway;
	varying vec3 vNormal, vColor;
	void main() {
		vColor = color;
		vNormal = normalize(mat3(modelMatrix) * normal);
		vec3 p = position;
		p.x += uSway * 0.22 * p.y * p.y * sin(p.y * 2.4 + uTime * 0.9);
		gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
	}
`;
const frag = /* glsl */ `
	uniform vec3 uSun, uWall;
	uniform float uNightly, uSway;
	varying vec3 vNormal, vColor;
	void main() {
		vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
		float light = mix(0.62 + 0.55 * max(dot(n, uSun), 0.0), 0.5 + 0.4 * max(dot(n, uSun), 0.0), uNightly);
		gl_FragColor = vec4(mix(vColor, uWall, 0.1 + 0.25 * uSway) * light, 1.0);
	}
`;

export function createModels(towns: Town[], palette: Palette, sun: { value: THREE.Vector3 }, inCity = false) {
	const uTime = { value: 0 }, group = new THREE.Group();
	const mat = new THREE.ShaderMaterial({
		vertexShader: vert, fragmentShader: frag, vertexColors: true, side: THREE.DoubleSide,
		uniforms: { uTime, uSway: palette.uSway, uNightly: palette.uNightly, uWall: palette.uniforms.uWall, uSun: sun },
	});
	const meshes = towns.map((t) => {
		if (!hasModel(t)) return null;
		const mesh = new THREE.Mesh(mergeGeometries(((inCity && MODELS[t.name].real) || MODELS[t.name]).make()), mat);
		mesh.matrixAutoUpdate = mesh.visible = false;
		mesh.frustumCulled = false;
		group.add(mesh);
		return mesh;
	});
	const south = new THREE.Vector3(), size = new THREE.Vector3();
	return {
		group,
		place(i: number, at: THREE.Vector3, up: THREE.Vector3, east: THREE.Vector3, north: THREE.Vector3, tall: number, time: number) {
			const mesh = meshes[i];
			if (!mesh) return;
			uTime.value = time;
			mesh.visible = true;
			mesh.matrix.makeBasis(east, up, south.copy(north).negate()).scale(size.setScalar(tall)).setPosition(at);
		},
		hide(i: number) { const mesh = meshes[i]; if (mesh) mesh.visible = false; },
		dispose() { meshes.forEach((m) => m?.geometry.dispose()); mat.dispose(); },
	};
}
