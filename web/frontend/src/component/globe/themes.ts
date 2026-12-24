import { Color, MathUtils } from "three";

/* Both styles draw the same planet and cities. Only the colors, taken from the home page's
   version of each style, and how much things sway are different. Each color is [day, night]. */
type Pair = [string, string];
const COLORS = {
	uPaper: ["#e8eaf0", "#0d1117"], // the page behind everything, and the haze at the horizon
	uSkyTop: ["#c9def0", "#10202f"],
	uSpaceTop: ["#e8eaf0", "#0d1117"],
	uRim: ["#8fcbf5", "#2f78ad"], // the glow around the planet's edge
	uLand: ["#d2d8e2", "#435469"],
	uWood: ["#b3cabd", "#2f5450"],
	uRock: ["#b3bac8", "#64778f"],
	uSnow: ["#fafbfd", "#8b9bb0"],
	uWater: ["#a5d5f6", "#0d2a42"],
	uInk: ["#3f5a78", "#7cc6f8"], // the dots
	uRoad: ["#f7f8fb", "#4e7391"],
	uWall: ["#f6f6f8", "#52637a"],
	uPane: ["#9db6cd", "#18222f"],
	uLight: ["#58b9f7", "#d3ebfc"],
	uFound: ["#2f97dd", "#58b9f7"],
	uUnfound: ["#cc0000", "#ff6b5e"],
} satisfies Record<string, Pair>;
export type ColorName = keyof typeof COLORS;

export interface Theme { colors: Record<ColorName, Pair>; relief: number; sway: number }

const classic: Theme = { colors: COLORS as Record<ColorName, Pair>, relief: 1, sway: 0 };
const surrealist: Theme = {
	colors: {
		uPaper: ["#e8d5bd", "#7d5140"], uSkyTop: ["#a9d3d6", "#0f3a47"], uSpaceTop: ["#c5dfe0", "#0f3a47"], uRim: ["#fff1d6", "#d2946a"],
		uLand: ["#d9b283", "#8a6549"], uWood: ["#b08a55", "#5f5a42"], uRock: ["#b0683f", "#6f3f30"], uSnow: ["#fbeed6", "#e0cba6"],
		uWater: ["#5fb8c2", "#1d5f6a"], uInk: ["#6a3a20", "#f2dcb4"], uRoad: ["#f3dfbd", "#c09468"],
		uWall: ["#f7e6cb", "#b08a68"], uPane: ["#a8603f", "#3a2a26"], uLight: ["#c2402a", "#ffe9b0"], uFound: ["#2f8e9c", "#8fd8d6"], uUnfound: ["#c2402a", "#ff8a5c"],
	},
	relief: 1.7, sway: 1,
};

export const themeFor = (art: string) => (art === "surrealist" ? surrealist : classic);

// One set of uniforms for every material, eased toward the style in use
export function createPalette(start: Theme, night: number) {
	const names = Object.keys(COLORS) as ColorName[];
	const a = new Color(), b = new Color();
	const uniforms = Object.fromEntries(names.map((n) => [n, { value: new Color() }])) as Record<ColorName, { value: Color }>;
	const palette = {
		uniforms, relief: { value: start.relief }, uSway: { value: start.sway }, uNightly: { value: night },
		ease(theme: Theme, dark: number, by: number) {
			for (const n of names) uniforms[n].value.lerp(a.set(theme.colors[n][0]).lerp(b.set(theme.colors[n][1]), dark), by);
			palette.relief.value = MathUtils.lerp(palette.relief.value, theme.relief, by);
			palette.uSway.value = MathUtils.lerp(palette.uSway.value, theme.sway, by);
			palette.uNightly.value = dark;
		},
	};
	palette.ease(start, night, 1);
	return palette;
}
export type Palette = ReturnType<typeof createPalette>;
