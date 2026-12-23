import type { Biome } from "./planet";

export interface Theme {
	land: Record<Biome, string>;
	water: [shallow: string, deep: string];
	tree: string;
	town: string[];
	roof: string;
	gem: string;
	route: string;
	// [day, night]
	haze: [string, string];
	zenith: [string, string];
	ambient: [string, string];
	sun: [string, string];
	stretch: number; // how much taller the land stands
	wobble: number;
	wire: number;
	paint: boolean; // brush-stroke pass over the finished frame
	real: boolean; // satellite imagery instead of the low-poly planet
}

const lowpoly: Theme = {
	land: { seabed: "#d9c48b", sand: "#f0dc9c", desert: "#e8b765", grass: "#7cc653", jungle: "#3fa650", taiga: "#4f9a6a", rock: "#a08c7d", snow: "#fbfdff" },
	water: ["#5fd3e6", "#2a8fd8"],
	tree: "#2f8a4a", town: ["#ffffff", "#ffe2b8", "#bfe3fb", "#f7c9c0"], roof: "#d8483e", gem: "#ffd23e", route: "#ffffff",
	haze: ["#cfeeff", "#2b3f78"], zenith: ["#4aa8ee", "#070b20"],
	ambient: ["#8fa6c4", "#2c3c78"], sun: ["#fff3da", "#5f78c8"],
	stretch: 1, wobble: 0, wire: 0, paint: false, real: false,
};

const THEMES: Record<string, Theme> = {
	"": { ...lowpoly, real: true },
	lowpoly,
	digital: {
		...lowpoly,
		land: { seabed: "#0c3a55", sand: "#58b9f7", desert: "#ff8a3c", grass: "#25e0a4", jungle: "#1fd070", taiga: "#30b8d8", rock: "#b05cff", snow: "#e8f6ff" },
		water: ["#1f86c4", "#123a78"],
		tree: "#0f7a5c", town: ["#ff3d8b", "#58b9f7", "#ffe14a"], roof: "#ff3d8b", gem: "#ffe14a", route: "#ff3d8b",
		haze: ["#1b4f8c", "#3a1764"], zenith: ["#050914", "#04040c"],
		ambient: ["#aaaaaa", "#777777"], sun: ["#ffffff", "#aaaaaa"],
		wire: 1,
	},
	impressionist: {
		...lowpoly,
		land: { seabed: "#d8c4a4", sand: "#f3dcae", desert: "#eeb27a", grass: "#a3bf62", jungle: "#5f9f6c", taiga: "#6f9d92", rock: "#b196b4", snow: "#fbf1ea" },
		water: ["#93cfd2", "#5a86c4"],
		tree: "#4c7d5c", town: ["#fdf0dc", "#f6c29a", "#e8a0a0"], roof: "#c8644a", gem: "#ffc44f", route: "#fff3df",
		haze: ["#fbe0c8", "#4a4a8c"], zenith: ["#8fb4de", "#161d48"],
		ambient: ["#a89cc4", "#4a4a90"], sun: ["#ffe8bf", "#7c80d0"],
		paint: true,
	},
	surrealist: {
		...lowpoly,
		land: { seabed: "#c99e6c", sand: "#ecc78e", desert: "#dd9450", grass: "#d9b06c", jungle: "#a98a4a", taiga: "#c08a62", rock: "#a2573c", snow: "#f6e8cf" },
		water: ["#7fc4bd", "#1f6a78"],
		tree: "#4d5a34", town: ["#fff2d8", "#f0b9a0", "#9cc4bc"], roof: "#8f3a2c", gem: "#f5e2a0", route: "#fff0cf",
		haze: ["#f4dfb8", "#b07050"], zenith: ["#4fa3ad", "#0c323f"],
		ambient: ["#a8957c", "#5a5a60"], sun: ["#ffe2ac", "#c08860"],
		stretch: 2.1, wobble: 0.35,
	},
};

export const themeFor = (art: string) => THEMES[art] ?? THEMES[""];
