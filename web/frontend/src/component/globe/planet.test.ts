import { describe, expect, test } from "vitest";
import type { Location } from "../../types";
import { area2, readTile } from "./mvt";
import { buildTowns, buildTrips, toLatLng, toVec } from "./planet";

const place = (city: string, lat: number, lng: number, more: Partial<Location> = {}): Location =>
	({ id: city, city, lat, lng, country: "Testland", ...more });

test("lat/lng survives the trip to the sphere and back", () => {
	const { lat, lng } = toLatLng(toVec(37.77, -122.42));
	expect(lat).toBeCloseTo(37.77);
	expect(lng).toBeCloseTo(-122.42);
});

describe("towns", () => {
	const towns = buildTowns([
		place("Oakland", 37.8, -122.27, { notable: true, notability: 3 }),
		place("San Francisco", 37.77, -122.42, { current: true }),
		place("New York", 40.71, -74),
		place("Layover", 10, 10, { layover: true }),
	]);

	test("group nearby places, name the town for the current one, and skip layovers", () => {
		expect(towns.map((t) => [t.name, t.places.length])).toEqual([["San Francisco", 2], ["New York", 1]]);
	});

	test("trips join different towns once", () => {
		const trips = buildTrips([
			{ from: "Oakland", to: "New York", mode: "Plane" },
			{ from: "New York", to: "San Francisco", mode: "Plane" },
			{ from: "Oakland", to: "San Francisco", mode: "Car" },
			{ from: "Oakland", to: "Nowhere", mode: "Car" },
		], towns);
		expect(trips).toEqual([{ from: 0, to: 1, mode: "Plane" }]);
	});
});

test("reads a vector tile polygon with its hole and properties", () => {
	// One layer, "b", with a height and a 10 x 10 square that has a 2 x 2 hole
	const msg = (tag: number, body: number[]) => [(tag << 3) | 2, body.length, ...body];
	const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
	const z = (n: number) => (n < 0 ? -n * 2 - 1 : n * 2);
	const shape = [9, z(0), z(0), 26, z(10), z(0), z(0), z(10), z(-10), z(0), 15, 9, z(4), z(-6), 26, z(0), z(2), z(2), z(0), z(0), z(-2), 15];
	const feature = [8, 7, ...msg(2, [0, 0]), 24, 3, ...msg(4, shape)];
	const layer = [...msg(1, str("b")), ...msg(2, feature), ...msg(3, str("height")), ...msg(4, [40, 42]), 40, 128, 32];
	const { b } = readTile(new Uint8Array(msg(3, layer)));
	expect(b.extent).toBe(4096);
	expect(b.features[0]).toMatchObject({ id: 7, type: 3, props: { height: 42 } });
	expect(b.features[0].rings.map(area2)).toEqual([200, -8]);
});
