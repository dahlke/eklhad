import { describe, expect, test } from "vitest";
import type { Location } from "../../types";
import { buildTowns, buildTrips, toLatLng, toVec, turnToward } from "./planet";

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

test("flying north, a target to the west is a left turn", () => {
	const north = toVec(90, 0);
	expect(turnToward(toVec(0, 0), north, toVec(0, -20))).toBeCloseTo(Math.PI / 2);
	expect(turnToward(toVec(0, 0), north, toVec(0, 20))).toBeCloseTo(-Math.PI / 2);
});
