import { Vector3 } from "three";
import type { Location } from "../../types";

// The planet is 100 units across its radius, so one unit is about 64 km
export const R = 100;
export const KM = 6371 / R;

const RAD = Math.PI / 180;

export function toVec(lat: number, lng: number): Vector3 {
	const c = Math.cos(lat * RAD);
	return new Vector3(c * Math.cos(lng * RAD), Math.sin(lat * RAD), -c * Math.sin(lng * RAD));
}

export function toLatLng(v: Vector3): { lat: number; lng: number } {
	return { lat: Math.asin(Math.max(-1, Math.min(1, v.y))) / RAD, lng: Math.atan2(-v.z, v.x) / RAD };
}

export interface Town {
	name: string;
	region: string;
	places: Location[];
	pos: Vector3; // unit vector
	rank: number; // 0-3, how much it stands out
	current: boolean;
	home: boolean;
	badge?: string;
}

// Places within this distance of a town's main place belong to that town
const TOWN_KM = 120;

const placeRank = (l: Location) =>
	(l.current ? 10 : 0) + (l.notable ? Math.min(Math.max(l.notability || 1, 1), 3) : 0) + (l.photourl ? 0.5 : 0);

// The strongest places found towns; the rest join the nearest one in reach
export function buildTowns(locations: Location[]): Town[] {
	const minDot = Math.cos(TOWN_KM / 6371);
	const towns: Town[] = [];
	for (const l of locations.filter((l) => !l.layover).sort((a, b) => placeRank(b) - placeRank(a))) {
		const pos = toVec(l.lat, l.lng);
		let best: Town | null = null;
		let bestDot = minDot;
		for (const t of towns) {
			const d = t.pos.dot(pos);
			if (d > bestDot) [best, bestDot] = [t, d];
		}
		if (best) {
			best.places.push(l);
		} else {
			const abroad = !["United States", "United States of America", "Canada"].includes(l.country ?? "");
			towns.push({
				name: l.city ?? "",
				region: (abroad ? l.country : l.stateprovinceregion) || l.country || "",
				places: [l], pos, rank: Math.min(3, Math.floor(placeRank(l))), current: false, home: false,
			});
		}
	}
	for (const t of towns) {
		t.current = t.places.some((p) => p.current);
		t.home = t.places.some((p) => p.home);
		t.badge = t.places.find((p) => p.badgeurl)?.badgeurl;
	}
	return towns;
}

export type TripRoute = { from: string; to: string; mode: string; path?: [number, number][] };
export interface Trip { from: number; to: number; mode: string }

// Trips between different towns, once per pair. Routes name cities, not rows, so a
// shared name (Saratoga CA and WY) resolves to the closest pair.
export function buildTrips(routes: TripRoute[], towns: Town[]): Trip[] {
	const byCity = new Map<string, { pos: Vector3; town: number }[]>();
	towns.forEach((t, town) => t.places.forEach((p) => {
		if (!p.city) return;
		if (!byCity.has(p.city)) byCity.set(p.city, []);
		byCity.get(p.city)!.push({ pos: toVec(p.lat, p.lng), town });
	}));
	const seen = new Set<string>();
	const trips: Trip[] = [];
	for (const { from, to, mode } of routes) {
		let best: [number, number] | null = null;
		let bestDot = -2;
		for (const a of byCity.get(from) ?? []) for (const b of byCity.get(to) ?? []) {
			const d = a.pos.dot(b.pos);
			if (d > bestDot) [best, bestDot] = [[a.town, b.town], d];
		}
		if (!best || best[0] === best[1]) continue;
		const key = `${Math.min(...best)}-${Math.max(...best)}`;
		if (seen.has(key)) continue;
		seen.add(key);
		trips.push({ from: best[0], to: best[1], mode });
	}
	return trips;
}

// Signed turn, in radians, from heading h to the great circle toward target. Positive is left.
export function turnToward(pos: Vector3, heading: Vector3, target: Vector3): number {
	const want = target.clone().addScaledVector(pos, -pos.dot(target)).normalize();
	return Math.atan2(new Vector3().crossVectors(heading, want).dot(pos), heading.dot(want));
}

/* Terrain */

const hash = (x: number, y: number, z: number) => {
	const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
	return s - Math.floor(s);
};

export function noise(x: number, y: number, z: number): number {
	const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
	const s = (t: number) => t * t * (3 - 2 * t);
	const u = s(x - xi), v = s(y - yi), w = s(z - zi);
	const mix = (a: number, b: number, t: number) => a + (b - a) * t;
	const at = (i: number, j: number, k: number) => hash(xi + i, yi + j, zi + k);
	return mix(
		mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v),
		mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w);
}

// Real mountain ranges, roughly: [height, half-width in units, ...lat/lng points]
const RANGES: [number, number, ...[number, number][]][] = [
	[2.6, 3.4, [60, -138], [52, -119], [46, -113], [40, -106.5], [36, -105.5]],
	[2.1, 1.5, [49, -121], [44, -121.8], [39.5, -120.6], [36.3, -118.5]],
	[1.1, 1.8, [45, -71.5], [41, -76.5], [35.5, -82.5]],
	[1.9, 2.2, [26, -106], [19.5, -99], [15, -91]],
	[3.1, 2.3, [9, -72.5], [0, -78.5], [-13, -73], [-21, -67.5], [-33, -70], [-47, -73]],
	[2.6, 1.5, [44.5, 7], [46.5, 9.5], [47, 13]],
	[1.6, 1.0, [43, -1], [42.5, 2]],
	[1.3, 1.6, [60.5, 7.5], [67, 16]],
	[1.3, 1.5, [44, 17], [40, 21.5]],
	[1.8, 1.4, [49, 20], [46, 25]],
	[2.1, 1.3, [43.3, 41], [42, 46.5]],
	[1.5, 1.6, [67, 63], [53, 58.5]],
	[3.7, 3.0, [36, 73], [30.5, 80.5], [28, 87], [28, 95]],
	[2.6, 3.2, [42, 75], [43, 86], [49, 89]],
	[2.0, 1.6, [31, -8], [35, 0]],
	[2.0, 2.4, [11, 39], [0, 37], [-9, 34]],
	[1.4, 1.5, [-29, 29.5], [-33, 21]],
	[1.3, 1.4, [-18, 145.5], [-28, 152], [-36.5, 148]],
	[2.2, 1.0, [-45, 168], [-42, 172.5]],
	[1.9, 1.0, [35.5, 137.5], [38, 140]],
	[1.6, 1.6, [64.6, -18], [64.4, -20]],
	[2.0, 1.6, [63, -151], [61.5, -143]],
];
const rangeVecs = RANGES.map(([h, w, ...pts]) => ({ h, w, pts: (pts as [number, number][]).map(([a, b]) => toVec(a, b).multiplyScalar(R)) }));

// Deserts, roughly: [lat, lng, lat radius, lng radius]
const DESERTS: [number, number, number, number][] = [
	[23, 10, 9, 30], [23, 46, 10, 13], [31, 58, 5, 8], [43, 105, 5, 13], [40, 62, 5, 10], [27, 71, 4, 4],
	[34, -113, 5, 6], [39, -116, 3.5, 4], [-25, 132, 7, 13], [-23, 18, 7, 6], [-23, -69, 6, 2.5], [-43, -68, 7, 3], [38, 83, 4, 9],
];

export type Biome = "seabed" | "sand" | "desert" | "grass" | "jungle" | "taiga" | "rock" | "snow";
export type LandSampler = (lat: number, lng: number) => number;

export function landSampler(px: Uint8ClampedArray, w: number, h: number): LandSampler {
	const at = (x: number, y: number) => px[(Math.max(0, Math.min(h - 1, y)) * w + ((x + w) % w)) * 4];
	return (lat, lng) => {
		const x = ((lng + 180) / 360) * w - 0.5, y = ((90 - Math.max(lat, -86)) / 180) * h - 0.5;
		const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
		const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
		const bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
		return (top * (1 - fy) + bottom * fy - 128) / 127; // -1 out at sea, 0 on the shore, 1 inland
	};
}

const segA = new Vector3(), segB = new Vector3();
function rangeHeight(p: Vector3): number {
	let out = 0;
	for (const { h, w, pts } of rangeVecs) {
		for (let i = 0; i + 1 < pts.length; i++) {
			segA.subVectors(p, pts[i]);
			segB.subVectors(pts[i + 1], pts[i]);
			const t = Math.max(0, Math.min(1, segA.dot(segB) / segB.lengthSq()));
			const d = segA.addScaledVector(segB, -t).length() / w;
			if (d < 1.6) out = Math.max(out, h * Math.exp(-d * d * 1.6));
		}
	}
	return out;
}

const smooth = (a: number, b: number, x: number) => {
	const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};

// Height above sea level, in units, for a unit vector
export function makeHeight(land: LandSampler, towns: Town[]) {
	const p = new Vector3();
	const near = Math.cos(2.6 / R);
	return (v: Vector3): number => {
		const { lat, lng } = toLatLng(v);
		const s = land(lat, lng);
		p.copy(v).multiplyScalar(R);
		let h = s <= 0
			? Math.max(-1.6, s * 3)
			: Math.min(0.3, s * 3) + smooth(0, 0.35, s) * (noise(p.x * 0.35, p.y * 0.35, p.z * 0.35) * 0.45
				+ rangeHeight(p) * (0.45 + 0.75 * noise(p.x * 0.8 + 9, p.y * 0.8, p.z * 0.8)));
		// Towns get level ground, which also keeps islands too small for the mesh above water
		for (const t of towns) {
			const d = t.pos.dot(v);
			if (d > near) h += (Math.max(0.3, Math.min(0.55, h)) - h) * (1 - smooth(1.5, 2.6, Math.acos(Math.min(1, d)) * R));
		}
		return h;
	};
}

export function biomeAt(v: Vector3, h: number): Biome {
	if (h < 0.02) return "seabed";
	const { lat, lng } = toLatLng(v);
	const n = noise(v.x * 14, v.y * 14, v.z * 14) - 0.5;
	const cold = Math.abs(lat) + n * 8;
	const greenland = lat > 60 && lng > -56 && lng < -20;
	if (cold > 71 || greenland || lat < -60 || h > 1.75 - Math.max(0, cold - 45) * 0.03) return "snow";
	if (h > 1.05) return "rock";
	for (const [a, b, ra, rb] of DESERTS) {
		if (((lat - a) / ra) ** 2 + ((lng - b) / rb) ** 2 < 1 + n * 0.7) return "desert";
	}
	if (h < 0.2) return "sand";
	if (cold > 54) return "taiga";
	return cold < 17 ? "jungle" : "grass";
}
