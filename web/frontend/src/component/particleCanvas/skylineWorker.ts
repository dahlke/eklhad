/* Builds a dot scene for any town on the globe from the same open map data the globe draws:
   real terrain, water and building heights. A place with few buildings gets a wider view of
   its landscape instead. Same layout as the scenes in terrain.bin (see landmark_terrain.py). */
import { area2 } from "../globe/mvt";
import { mapTile, terrain } from "../globe/tiles";
import { drawSight, type Mark, sightsFor } from "./sights";

export interface Place { name: string; lat: number; lng: number; heading: number; wild: boolean }
export interface SkylineRequest { place: Place; rows: number; cols: number; aspect: number; meters: number[] } // meters: panel heights per meter, at the front and back
export interface Skyline { name: string; heights?: Float32Array; runs?: Uint8Array; beacons?: Uint8Array; marks?: Mark[] } // no heights if it failed

const STEP = 2.5;                         // meters per unit of height in runs and beacons
const ANCHOR_ROW = 0.4, ANCHOR_COL = 0.6; // where the place stands, clear of the text on the left
const MAX_DOTS = 14000, MAX_RUNS = 2600;  // about what the busiest hand-made scenes draw
const PX = 256;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

interface Building { row: number; left: number; right: number; height: number }

async function look({ place, rows, cols, aspect, meters }: SkylineRequest, wild: boolean): Promise<Skyline | null> {
	const z = wild ? 11 : 14, up = wild ? 0 : 2, wide = wild ? 12000 : 3000, deep = wild ? 14000 : 3600;
	const n = 2 ** z, lat = (place.lat * Math.PI) / 180, span = (40075016.7 / n) * Math.cos(lat);
	const x0 = ((place.lng + 180) / 360) * n, y0 = ((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2) * n;
	const sin = Math.sin((place.heading * Math.PI) / 180), cos = Math.cos((place.heading * Math.PI) / 180);

	// Where each dot of ground is on the map, in tiles
	const spots = Array.from({ length: rows * cols }, (_, i) => {
		const ahead = (Math.floor(i / cols) / (rows - 1) - ANCHOR_ROW) * deep, right = ((i % cols) / (cols - 1) - ANCHOR_COL) * wide;
		return [x0 + (ahead * sin + right * cos) / span, y0 - (ahead * cos - right * sin) / span];
	});
	const keys = [...new Set(spots.map(([x, y]) => `${Math.floor(x)}/${Math.floor(y)}`))];
	const buildings: Building[] = [];
	const tiles = new Map(await Promise.all(keys.map(async (key) => {
		const [x, y] = key.split("/").map(Number);
		const [tile, ele] = await Promise.all([mapTile(z, x, y), terrain(z - up, x >> up, y >> up)]);
		const ctx = new OffscreenCanvas(PX, PX).getContext("2d", { willReadFrequently: true })!;
		for (const f of tile.water?.features ?? []) {
			if (f.type !== 3 || f.props.brunnel === "tunnel") continue;
			const k = PX / tile.water.extent;
			ctx.beginPath();
			for (const ring of f.rings) { for (let i = 0; i < ring.length; i += 2) ctx.lineTo(ring[i] * k, ring[i + 1] * k); ctx.closePath(); }
			ctx.fill("evenodd");
		}
		const wet = ctx.getImageData(0, 0, PX, PX).data;
		for (const f of (!wild && tile.building?.features) || []) {
			if (f.type !== 3 || f.props.hide_3d) continue;
			const extent = tile.building.extent;
			for (const ring of f.rings) {
				if (area2(ring) <= 0) continue;
				let left = Infinity, right = -Infinity, ahead = 0, cx = 0, cy = 0;
				const m = ring.length / 2;
				for (let i = 0; i < ring.length; i += 2) {
					const east = (x + ring[i] / extent - x0) * span, north = -(y + ring[i + 1] / extent - y0) * span, r = east * cos - north * sin;
					left = Math.min(left, r); right = Math.max(right, r);
					ahead += (east * sin + north * cos) / m; cx += ring[i] / m; cy += ring[i + 1] / m;
				}
				if (cx < 0 || cy < 0 || cx >= extent || cy >= extent) continue; // the next tile has it too
				const row = ahead / deep + ANCHOR_ROW, col = (left + right) / 2 / wide + ANCHOR_COL;
				if (row > 0 && row < 1 && col > 0 && col < 1) buildings.push({ row, left, right, height: Math.max(3, Number(f.props.render_height) || 0) });
			}
		}
		return [key, { ele, wet }] as const;
	})));
	if (!wild && buildings.length < 150) return null;

	/* Ground, measured from the lowest land in view */
	const raw = spots.map(([x, y]) => {
		const { ele, wet } = tiles.get(`${Math.floor(x)}/${Math.floor(y)}`)!;
		const u = x - Math.floor(x), v = y - Math.floor(y);
		if (wet[(Math.floor(v * PX) * PX + Math.floor(u * PX)) * 4 + 3] > 127) return null;
		const part = 256 / 2 ** up, ex = (Math.floor(x) % 2 ** up) * part + u * part, ey = (Math.floor(y) % 2 ** up) * part + v * part;
		return ele[Math.floor(ey) * 256 + Math.floor(ex)];
	});
	const land = raw.filter((h): h is number => h !== null).sort((a, b) => a - b);
	const low = land[Math.floor(land.length * 0.01)] ?? 0, relief = Math.max(1, (land[Math.floor(land.length * 0.99)] ?? 0) - low);
	const tall = wild ? clamp(330 / relief, 0.15, 3) : clamp(90 / relief, 0.15, 1.5);
	const heights = Float32Array.from(raw, (h) => (h === null ? 0 : Math.max(STEP, (h - low) * tall)));

	/* Buildings, tallest first, each a few upright lines. Low towns are drawn taller than life. */
	const runs: number[] = [], beacons: number[] = [];
	const byte = (f: number) => Math.round(clamp(f, 0, 1) * 255), steps = (m: number) => Math.round(clamp(m / STEP, 0, 255));
	const groundAt = (row: number, col: number) => heights[Math.round(row * (rows - 1)) * cols + Math.round(clamp(col, 0, 1) * (cols - 1))];
	buildings.sort((a, b) => b.height - a.height);
	const stretch = clamp(230 / (buildings[0]?.height ?? 1), 0.4, 4);
	let dots = 0;
	const sights = sightsFor(place.name).filter((s) => s.shape()), clear = sights.length ? 0.3 : 0; // the front is for the landmarks
	for (const b of buildings) {
		if (b.row < clear) continue;
		if (dots > MAX_DOTS || runs.length > MAX_RUNS * 4) break;
		const middle = (b.left + b.right) / 2 / wide + ANCHOR_COL, base = groundAt(b.row, middle), top = base + b.height * stretch;
		const lines = clamp(Math.round((b.right - b.left) / 9), 1, 7);
		for (let i = 0; i < lines; i++) {
			const col = (b.left + ((i + 0.5) / lines) * (b.right - b.left)) / wide + ANCHOR_COL;
			if (col <= 0 || col >= 1) continue;
			runs.push(byte(b.row), byte(col), steps(base), steps(top));
			dots += (b.height * stretch) / (2 * (1 + 1.7 * b.row)) + 1;
		}
		if (beacons.length < 6 && !beacons.some((c, i) => i % 3 === 1 && Math.abs(c - byte(middle)) < 6)) beacons.push(byte(b.row), byte(middle), steps(top));
	}
	if (wild) {
		const peak = heights.indexOf(Math.max(...heights));
		beacons.push(byte(Math.floor(peak / cols) / (rows - 1)), byte((peak % cols) / (cols - 1)), steps(heights[peak]));
	}
	/* What the place is known for, back to front */
	const marks = sights.flatMap((s) => {
		const mark = drawSight(s, aspect, (row) => 1 / (1 / meters[0] + (1 / meters[1] - 1 / meters[0]) * row));
		return mark ? [{ ...mark, base: groundAt(s.row, 0.5 + (s.x - 0.5) / 2) }] : [];
	});
	if (marks.length) beacons.length = 0; // the lights would shine through
	return { name: place.name, marks, heights, runs: new Uint8Array(runs), beacons: new Uint8Array(beacons) };
}

self.onmessage = async (e: MessageEvent<SkylineRequest>) => {
	const reply = (s: Skyline) => (self as unknown as { postMessage(m: Skyline): void }).postMessage(s);
	try {
		reply(((!e.data.place.wild && await look(e.data, false)) || await look(e.data, true))!);
	} catch { reply({ name: e.data.place.name }); }
};
