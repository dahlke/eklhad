/* Turns map tiles into city pieces off the main thread: a painted ground, extruded
   buildings and tree positions. Data: OpenStreetMap by way of OpenFreeMap, and Mapzen terrain. */
import { ShapeUtils, Vector2 } from "three";
import { treeline } from "./planet";
import { area2, readTile, type Feature } from "./mvt";

export interface TileRequest { key: string; z: number; x: number; y: number; px: number; detail: boolean; trees: number; woods: number[] /* how wooded each corner is */ }
export interface BuiltTile {
	key: string;
	failed?: boolean;
	span: number; // meters across
	grid: number; // heights per side
	heights: Float32Array;
	image?: ImageBitmap;
	position?: Int16Array; // decimeters from the tile's north-west corner, at the height of its middle
	normal?: Int8Array;
	color?: Uint8Array; // the last channel is a seed, with glass towers in its upper half
	wall?: Uint16Array; // decimeters along and up the wall
	index?: Uint32Array;
	trees?: Float32Array; // x, y, z, size
	firs?: boolean; // the trees are conifers
}

const post = self as unknown as { postMessage(m: BuiltTile, t: Transferable[]): void };
const GRID = 41;
let source: Promise<string> | null = null;
const template = () => source ??= fetch("https://tiles.openfreemap.org/planet").then((r) => r.json()).then((j) => j.tiles[0] as string).catch((e) => { source = null; throw e; });

/* Ground colors */
const BARE = "#aaa598", WATER = "#245a78", WOOD = "#4a5a3a", GRASS = "#76835a", ASPHALT = "#5f5c64", WALK = "#bdb8ad";
const COVER: Record<string, string> = { wood: WOOD, grass: GRASS, sand: "#d8c9a0", rock: "#9a938a", ice: "#eef3f6", farmland: "#a39c6c", wetland: "#75885c" };
const USE: Record<string, string> = {
	pitch: "#6f9a5a", track: "#b07a60", playground: "#b9a98a", stadium: "#a7a9a0", cemetery: "#869a68", zoo: GRASS,
	industrial: "#aba79f", railway: "#918b84", commercial: "#b4afa5", retail: "#b6afa3", school: "#b3ad9c", university: "#a9ab93", hospital: "#b9b3aa",
};
const ROADS: Record<string, number> = { motorway: 20, trunk: 17, primary: 15, secondary: 13, tertiary: 11, minor: 9, busway: 7, service: 4.5, raceway: 9, track: 3, path: 2, pier: 5 };
const WALLS = ["#d9d2c4", "#c9bfae", "#e6e1d6", "#b9a48e", "#d3c3a8", "#c4cacd", "#a88672", "#dcd6cf", "#cfc6bd", "#b7b9b8"];
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const WALL_RGB = WALLS.map(rgb);
const hash = (a: number, b: number) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };

const cache = new Map<string, Promise<Float32Array>>();
function terrain(z: number, x: number, y: number) {
	const key = `${z}/${x}/${y}`;
	let t = cache.get(key);
	if (!t) {
		t = (async () => {
			const blob = await (await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`)).blob();
			const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
			const ctx = new OffscreenCanvas(256, 256).getContext("2d", { willReadFrequently: true })!;
			ctx.drawImage(bmp, 0, 0);
			bmp.close();
			const d = ctx.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
			for (let i = 0; i < out.length; i++) out[i] = Math.max(0, d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768);
			return out;
		})().catch(() => new Float32Array(65536)); // flat ground beats no city
		cache.set(key, t);
		if (cache.size > 24) cache.delete(cache.keys().next().value!);
	}
	return t;
}

async function build(r: TileRequest): Promise<[BuiltTile, Transferable[]]> {
	const near = r.z >= 14, up = near ? 2 : 0;
	const n = 2 ** r.z;
	const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (r.y + 0.5)) / n)));
	const span = (40075016.7 / n) * Math.cos(lat);
	const [tile, ele] = await Promise.all([
		template().then((t) => fetch(t.replace("{z}", `${r.z}`).replace("{x}", `${r.x}`).replace("{y}", `${r.y}`)))
			.then(async (res) => (res.ok ? readTile(new Uint8Array(await res.arrayBuffer())) : {})),
		terrain(r.z - up, r.x >> up, r.y >> up),
	]);

	/* Hills */
	const part = 256 / 2 ** up, ox = (r.x % 2 ** up) * part, oy = (r.y % 2 ** up) * part;
	const sample = (u: number, v: number) => {
		const x = Math.min(254.999, Math.max(0, ox + u * part - 0.5)), y = Math.min(254.999, Math.max(0, oy + v * part - 0.5));
		const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * 256 + x0;
		return (ele[i] * (1 - fx) + ele[i + 1] * fx) * (1 - fy) + (ele[i + 256] * (1 - fx) + ele[i + 257] * fx) * fy;
	};
	const heights = new Float32Array(GRID * GRID);
	for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) heights[j * GRID + i] = sample(i / (GRID - 1), j / (GRID - 1));
	// The drawn ground is flat between grid points, so things that stand on it use the same surface
	const onGround = (u: number, v: number) => {
		const x = Math.min(0.99999, Math.max(0, u)) * (GRID - 1), y = Math.min(0.99999, Math.max(0, v)) * (GRID - 1);
		const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * GRID + x0;
		return (heights[i] * (1 - fx) + heights[i + 1] * fx) * (1 - fy) + (heights[i + GRID] * (1 - fx) + heights[i + GRID + 1] * fx) * fy;
	};

	/* Painted ground */
	const canvas = new OffscreenCanvas(r.px, r.px), ctx = canvas.getContext("2d", { alpha: false })!;
	const perMeter = r.px / span;
	const trace = (f: Feature, extent: number, close: boolean) => {
		const k = r.px / extent;
		ctx.beginPath();
		for (const ring of f.rings) {
			ctx.moveTo(ring[0] * k, ring[1] * k);
			for (let i = 2; i < ring.length; i += 2) ctx.lineTo(ring[i] * k, ring[i + 1] * k);
			if (close) ctx.closePath();
		}
	};
	const fill = (layer: string, color: (f: Feature) => string | undefined) => {
		const l = tile[layer];
		for (const f of l?.features ?? []) {
			const c = f.type === 3 && color(f);
			if (c) { trace(f, l.extent, true); ctx.fillStyle = c; ctx.fill("evenodd"); }
		}
	};
	// Bare ground takes on the green of any forest the photo shows, except in town
	const [wa, wb, wc, wd] = (tile.building?.features.length ?? 0) > 400 ? [0, 0, 0, 0] : r.woods, bare = rgb(BARE), leafy = rgb(WOOD);
	const woodsAt = (u: number, v: number) => (wa * (1 - u) + wb * u) * (1 - v) + (wc * (1 - u) + wd * u) * v;
	const wild = (u: number, v: number) => { const k = Math.min(1, Math.max(0, (woodsAt(u, v) - 0.12) / 0.33)); return bare.map((c, i) => c + (leafy[i] - c) * k); };
	const PATCH = 32, patch = new ImageData(PATCH, PATCH);
	for (let j = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++) patch.data.set([...wild((i + 0.5) / PATCH, (j + 0.5) / PATCH), 255], (j * PATCH + i) * 4);
	const swatch = new OffscreenCanvas(PATCH, PATCH);
	swatch.getContext("2d")!.putImageData(patch, 0, 0);
	ctx.drawImage(swatch, 0, 0, r.px, r.px);
	fill("landuse", (f) => (f.props.class === "residential" ? "#b3aca0" : near ? USE[f.props.class as string] : undefined));
	fill("landcover", (f) => COVER[f.props.class as string]);
	fill("landuse", (f) => (["pitch", "track", "playground"].includes(f.props.class as string) ? USE[f.props.class as string] : undefined));
	fill("water", (f) => (f.props.brunnel === "tunnel" ? undefined : WATER));
	ctx.lineCap = ctx.lineJoin = "round";
	const rivers = tile.waterway;
	for (const f of rivers?.features ?? []) if (f.type === 2 && f.props.brunnel !== "tunnel") {
		trace(f, rivers.extent, false);
		ctx.strokeStyle = WATER; ctx.lineWidth = Math.max(1, (f.props.class === "river" ? 18 : 4) * perMeter); ctx.stroke();
	}
	fill("aeroway", () => "#8b8a90");
	// Remember the water before roads cross it
	const wetMap = near ? ctx.getImageData(0, 0, r.px, r.px).data : null, blue = rgb(WATER);
	const isWet = (x: number, z: number) => {
		const px = Math.floor(x * perMeter), py = Math.floor(z * perMeter);
		if (px < 0 || py < 0 || px >= r.px || py >= r.px) return null;
		const i = (py * r.px + px) * 4;
		return Math.abs(wetMap![i] - blue[0]) + Math.abs(wetMap![i + 1] - blue[1]) + Math.abs(wetMap![i + 2] - blue[2]) < 8;
	};
	const ways = tile.transportation;
	const raised = (f: Feature) => near && f.type === 2 && f.props.brunnel === "bridge" && ROADS[f.props.class as string] >= 9;
	const drive = (ways?.features ?? []).filter((f) => f.type === 2 && f.props.brunnel !== "tunnel" && ROADS[f.props.class as string] && !raised(f)
		&& !(near && f.props.brunnel === "bridge" && f.props.class === "path"))
		.sort((a, b) => ROADS[a.props.class as string] - ROADS[b.props.class as string]);
	for (const f of ways?.features ?? []) if (f.type === 3 && f.props.class !== "bridge") { trace(f, ways.extent, true); ctx.fillStyle = WALK; ctx.fill("evenodd"); }
	const wide = (f: Feature) => ROADS[f.props.class as string] * (f.props.ramp ? 0.55 : f.props.oneway && ROADS[f.props.class as string] > 11 ? 0.75 : 1);
	if (near) for (const f of drive) {
		const c = f.props.class as string;
		if (ROADS[c] < 9 || c === "motorway") continue;
		trace(f, ways.extent, false);
		ctx.strokeStyle = WALK; ctx.lineWidth = (wide(f) + 6) * perMeter; ctx.stroke();
	}
	for (const f of drive) {
		const c = f.props.class as string, foot = c === "path" || c === "pier" || c === "track";
		if (foot && !near) continue;
		trace(f, ways.extent, false);
		ctx.strokeStyle = foot ? "#c8bea8" : ASPHALT; ctx.lineWidth = Math.max(near ? 1 : 0.9, wide(f) * perMeter); ctx.stroke();
	}
	if (r.detail) for (const f of drive) {
		if (ROADS[f.props.class as string] < 11) continue;
		trace(f, ways.extent, false);
		ctx.setLineDash([5 * perMeter, 7 * perMeter]);
		ctx.strokeStyle = "#cfcbb8"; ctx.lineWidth = 0.6 * perMeter; ctx.stroke();
		ctx.setLineDash([]);
	}
	for (const f of ways?.features ?? []) if (near && f.type === 2 && f.props.class === "rail" && f.props.brunnel !== "tunnel") {
		trace(f, ways.extent, false);
		ctx.strokeStyle = "#5f5a56"; ctx.lineWidth = 3 * perMeter; ctx.stroke();
	}

	if (r.trees) fill("building", () => "#b0aaa0"); // so no tree grows indoors

	const out: BuiltTile = { key: r.key, span, grid: GRID, heights };
	const send: Transferable[] = [heights.buffer as ArrayBuffer];

	/* Trees grow wherever the ground was painted green, and here and there on sidewalks */
	if (r.trees) {
		const d = ctx.getImageData(0, 0, r.px, r.px).data, spots: number[] = [];
		const wood = rgb(WOOD), grass = rgb(GRASS), walk = rgb(WALK), step = 11 * perMeter;
		// Conifers up north, up high, and along the California coast, where redwoods pass 90 m
		const deg = (lat * 180) / Math.PI, lng = ((r.x + 0.5) / n) * 360 - 180, wooded = woodsAt(0.5, 0.5), limit = treeline(deg);
		const redwoods = wooded > 0.3 && deg > 36 && deg < 42.2 && lng > -124.6 && lng < -123.2 + (40 - deg) * 0.4;
		out.firs = wooded > 0.25 && (redwoods || Math.abs(deg) > 37 || heights[(GRID * GRID) >> 1] > 1200);
		const is = (i: number, c: number[]) => Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]) < 5;
		for (let y = step / 2, j = 0; y < r.px; y += step, j++) for (let x = step / 2, i = 0; x < r.px; x += step, i++) {
			const px = Math.min(r.px - 1, x + (hash(i, j) - 0.5) * step), py = Math.min(r.px - 1, y + (hash(j, i + 7) - 0.5) * step);
			const at = (Math.floor(py) * r.px + Math.floor(px)) * 4, luck = hash(i + 3, j * 1.7);
			const u = px / r.px, v = py / r.px, open = wild(u, v), forest = is(at, wood) || (woodsAt(u, v) > 0.15 && Math.abs(d[at] - open[0]) + Math.abs(d[at + 1] - open[1]) + Math.abs(d[at + 2] - open[2]) < 12);
			if (!(is(at, wood) ? luck < 0.85 : forest ? luck < woodsAt(u, v) : is(at, grass) ? luck < 0.16 : is(at, walk) && luck < 0.16)) continue;
			const ground = onGround(u, v), vary = 0.7 + hash(i, j + 5) * 0.8;
			if (ground > limit - hash(j, i) * 300) continue;
			spots.push(u * span, ground, v * span, (out.firs ? (redwoods && forest ? 62 : forest ? 22 : 11) : forest ? 6 : 4) * vary);
		}
		// Too many for the graphics chip: thin them evenly
		const count = spots.length / 4, keep = Math.min(count, r.trees);
		out.trees = new Float32Array(keep * 4);
		for (let k = 0; k < keep; k++) { const s = Math.floor((k * count) / keep) * 4; out.trees.set(spots.slice(s, s + 4), k * 4); }
		send.push(out.trees.buffer as ArrayBuffer);
	}

	/* Buildings: real footprints raised to their recorded height */
	const level = onGround(0.5, 0.5);
	const pos: number[] = [], nor: number[] = [], col: number[] = [], wall: number[] = [], idx: number[] = [];
	const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, along: number, high: number, c: number[], seed: number) => {
		pos.push(Math.round(x * 10), Math.round((y - level) * 10), Math.round(z * 10), 0);
		nor.push(Math.round(nx * 127), Math.round(ny * 127), Math.round(nz * 127), 0);
		col.push(c[0], c[1], c[2], seed);
		wall.push(Math.min(65535, Math.round(along * 10)), Math.min(65535, Math.max(0, Math.round(high * 10))));
	};

	/* Bridges: decks that climb as they leave the shore. The data has no heights for them, so
	   how much water is around says how high: a canal gets a low one, a bay a tall one. */
	const deckAt = (x: number, z: number) => {
		let wet = 0, seen = 0;
		for (let i = 0; i < 24; i++) {
			const far = 240 * Math.sqrt((i + 0.5) / 24), w = isWet(x + Math.cos(i * 2.4) * far, z + Math.sin(i * 2.4) * far);
			if (w !== null) { seen++; wet += Number(w); }
		}
		const open = Math.min(1, Math.max(0, (wet / Math.max(1, seen) - 0.3) / 0.65));
		return onGround(x / span, z / span) + 1 + 58 * open * open * (3 - 2 * open);
	};
	for (const f of ways?.features ?? []) if (raised(f)) {
		const k = span / ways.extent, half = wide(f) / 2 + 1, deep = 3;
		for (const ring of f.rings) for (let i = 0; i + 3 < ring.length; i += 2) {
			const ax = ring[i] * k, az = ring[i + 1] * k, bx = ring[i + 2] * k, bz = ring[i + 3] * k, len = Math.hypot(bx - ax, bz - az);
			if (len < 0.1) continue;
			const steps = Math.ceil(len / 40), sx = (-(bz - az) / len) * half, sz = ((bx - ax) / len) * half;
			for (let j = 0; j < steps; j++) {
				const [x0, z0, x1, z1] = [j / steps, (j + 1) / steps].flatMap((t) => [ax + (bx - ax) * t, az + (bz - az) * t]);
				const y0 = deckAt(x0, z0), y1 = deckAt(x1, z1), gray = [112, 110, 114], edge = [168, 162, 152];
				for (const [side, dy, ny] of [[1, 0, 1], [1, -deep, -1]] as const) {
					const s = pos.length / 4;
					put(x0 + sx, y0 + dy, z0 + sz, 0, ny, 0, 0, 0, gray, 40); put(x0 - sx, y0 + dy, z0 - sz, 0, ny, 0, 0, 0, gray, 40);
					put(x1 + sx, y1 + dy, z1 + sz, 0, ny, 0, 0, 0, gray, 40); put(x1 - sx, y1 + dy, z1 - sz, 0, ny, 0, 0, 0, gray, 40);
					if (ny * side > 0) idx.push(s, s + 2, s + 1, s + 1, s + 2, s + 3); else idx.push(s, s + 1, s + 2, s + 1, s + 3, s + 2);
				}
				for (const side of [1, -1]) {
					const s = pos.length / 4, nx = (sx / half) * side, nz = (sz / half) * side;
					put(x0 + sx * side, y0 + 0.8, z0 + sz * side, nx, 0, nz, 0, 0, edge, 40); put(x0 + sx * side, y0 - deep, z0 + sz * side, nx, 0, nz, 0, 0, edge, 40);
					put(x1 + sx * side, y1 + 0.8, z1 + sz * side, nx, 0, nz, 0, 0, edge, 40); put(x1 + sx * side, y1 - deep, z1 + sz * side, nx, 0, nz, 0, 0, edge, 40);
					if (side > 0) idx.push(s, s + 1, s + 2, s + 1, s + 3, s + 2); else idx.push(s, s + 2, s + 1, s + 1, s + 2, s + 3);
				}
			}
		}
	}
	const l = near ? tile.building : undefined;
	if (l) for (const f of l.features) {
		if (f.type !== 3 || f.props.hide_3d) continue;
		const k = span / l.extent;
		const top = Math.max(3, Number(f.props.render_height) || 0), low = Number(f.props.render_min_height) || 0;
		const given = typeof f.props.colour === "string" && /^#[0-9a-f]{6}$/i.test(f.props.colour) ? rgb(f.props.colour) : null;
		for (let g = 0; g < f.rings.length; g++) {
			const outer = f.rings[g];
			if (area2(outer) <= 0) continue;
			const rings = [outer];
			while (g + 1 < f.rings.length && area2(f.rings[g + 1]) < 0) rings.push(f.rings[++g]);
			const size = (area2(outer) / 2) * k * k;
			if (size < (r.detail ? 12 : 60) && top < 20) continue;
			let cx = 0, cy = 0, floor = Infinity;
			for (let i = 0; i < outer.length; i += 2) {
				cx += outer[i]; cy += outer[i + 1];
				floor = Math.min(floor, onGround(outer[i] / l.extent, outer[i + 1] / l.extent));
			}
			cx /= outer.length / 2; cy /= outer.length / 2;
			// Tiles overlap a little; whichever holds the middle draws the building
			if (cx < 0 || cy < 0 || cx >= l.extent || cy >= l.extent) continue;
			// On a slope the walls reach down to the lowest corner, and the roof is measured from the middle
			const mid = onGround(cx / l.extent, cy / l.extent), y1 = mid + top, y0 = low ? mid + low : floor - 1;
			const luck = hash(Math.round(cx), Math.round(cy)), glass = !given && top > 55 && luck > 0.5;
			const tone = given ?? (glass ? [118, 134, 148] : WALL_RGB[Math.floor(hash(Math.round(cy), Math.round(cx)) * WALL_RGB.length)]);
			const seed = Math.floor(luck * 127) + (glass ? 128 : 0);
			for (const ring of rings) {
				let along = 0;
				for (let i = 0, m = ring.length; i < m; i += 2) {
					const ax = ring[i] * k, az = ring[i + 1] * k, bx = ring[(i + 2) % m] * k, bz = ring[(i + 3) % m] * k;
					const len = Math.hypot(bx - ax, bz - az);
					if (len < 0.05) continue;
					const nx = (bz - az) / len, nz = -(bx - ax) / len, s = pos.length / 4;
					put(ax, y0, az, nx, 0, nz, along, y0 - mid + 5, tone, seed); put(bx, y0, bz, nx, 0, nz, along + len, y0 - mid + 5, tone, seed);
					put(bx, y1, bz, nx, 0, nz, along + len, top + 5, tone, seed); put(ax, y1, az, nx, 0, nz, along, top + 5, tone, seed);
					idx.push(s, s + 2, s + 1, s, s + 3, s + 2);
					along += len;
				}
			}
			const flat = rings.map((ring) => { const p: Vector2[] = []; for (let i = 0; i < ring.length; i += 2) p.push(new Vector2(ring[i] * k, ring[i + 1] * k)); return p; });
			const lid = 0.78 + hash(cx, cy + 3) * 0.3, roof = [150, 146, 141].map((c, i) => Math.min(255, (c * 0.65 + tone[i] * 0.35) * lid));
			const faces = ShapeUtils.triangulateShape(flat[0], flat.slice(1)), s = pos.length / 4, p = flat.flat();
			for (const c of p) put(c.x, y1, c.y, 0, 1, 0, 0, 0, roof, seed);
			for (const [a, b, c] of faces) {
				const turn = (p[b].x - p[a].x) * (p[c].y - p[a].y) - (p[b].y - p[a].y) * (p[c].x - p[a].x);
				if (turn > 0) idx.push(s + a, s + c, s + b); else idx.push(s + a, s + b, s + c);
			}
		}
	}
	if (idx.length) {
		out.position = new Int16Array(pos); out.normal = new Int8Array(nor); out.color = new Uint8Array(col); out.wall = new Uint16Array(wall); out.index = new Uint32Array(idx);
		send.push(...[out.position, out.normal, out.color, out.wall, out.index].map((a) => a.buffer as ArrayBuffer));
	}
	out.image = canvas.transferToImageBitmap();
	send.push(out.image);
	return [out, send];
}

self.onmessage = (e: MessageEvent<TileRequest>) => {
	build(e.data).then(([t, send]) => post.postMessage(t, send), () => post.postMessage({ key: e.data.key, failed: true, span: 0, grid: 0, heights: new Float32Array() }, []));
};
