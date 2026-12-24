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

// About how high trees grow, in meters: 2,600 at Shasta, 2,350 in the Alps
export const treeline = (lat: number) => Math.max(300, 5200 - 62 * Math.abs(lat));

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

// Sacramento has its own beam, so it founds a town ahead of the equally ranked places around it
const first = (l: Location) => Number(l.city === "Sacramento");

// The strongest places found towns; the rest join the nearest one in reach
export function buildTowns(locations: Location[]): Town[] {
	const minDot = Math.cos(TOWN_KM / 6371);
	const towns: Town[] = [];
	for (const l of locations.filter((l) => !l.layover).sort((a, b) => placeRank(b) - placeRank(a) || first(b) - first(a))) {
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
