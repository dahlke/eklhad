import * as THREE from "three";
import type { Town } from "./planet";
import type { Palette } from "./themes";

/* Every town has a beam of light, after the purple one Sacramento sends up when the Kings
   win. It is dim until someone visits, then shoots up in the town's own colors. */

interface Beam {
	colors: string[]; // one ray each, side by side
	way?: "twin" | "fan" | "sweep" | "aurora";
	at?: [number, number]; // where it stands in the city, if not at the town's own spot
}

const AURORA: Beam = { colors: ["#2fd08a", "#35c7b0", "#5b8def", "#9a62e0", "#2fd08a"], way: "aurora" };
const BEAMS: Record<string, Beam> = {
	"Sacramento": { colors: ["#6a2cc9"], at: [38.5802, -121.4997] }, // Golden 1 Center
	"San Francisco": { colors: ["#f04a1d"], at: [37.7899, -122.3969] }, // Golden Gate orange, from Salesforce Tower
	"Chicago": { colors: ["#41b6e6", "#e4002b", "#41b6e6"], at: [41.8789, -87.6359] }, // the flag, from Willis Tower
	"New York": { colors: ["#4f86ff", "#4f86ff"], way: "twin", at: [40.7115, -74.0134] },
	"Los Angeles": { colors: ["#fdb927", "#7a3fb0", "#fdb927"], way: "fan", at: [34.043, -118.2673] },
	"Las Vegas": { colors: ["#ff3fa4", "#ffb52e", "#18b9e0"], way: "fan", at: [36.0955, -115.1761] }, // the Luxor
	"Paris": { colors: ["#e39a12", "#f0b83c", "#f0b83c"], way: "sweep", at: [48.8584, 2.2945] }, // the Eiffel Tower
	"New Orleans": { colors: ["#6b2fa0", "#1f9d55", "#e0a919"] },
	"Seattle": { colors: ["#1f9d6b", "#2b6cb0"], at: [47.6205, -122.3493] },
	"Miami": { colors: ["#ff4f9a", "#12b8c4"] },
	"Boston": { colors: ["#12854a"] },
	"Washington": { colors: ["#d7263d", "#3b6fd4"], at: [38.8895, -77.0353] },
	"Philadelphia": { colors: ["#0b6e74"] },
	"Pittsburgh": { colors: ["#e8ab00"] },
	"Detroit": { colors: ["#1a73c7"] },
	"Denver": { colors: ["#f26522", "#2456a6"] },
	"Phoenix": { colors: ["#e8622c", "#7a3fb0"] },
	"Austin": { colors: ["#cf5b12"] },
	"Atlanta": { colors: ["#d7263d"] },
	"San Diego": { colors: ["#c98a12", "#7a4a24"] },
	"Milwaukee": { colors: ["#2b7a4b", "#d8b76a"] },
	"Minneapolis": { colors: ["#5a35a8", "#e8ab00"] },
	"Nashville": { colors: ["#e8ab00"] },
	"Cleveland": { colors: ["#8c1f3d", "#e0a919"] },
	"Cape Canaveral": { colors: ["#ff6a1a", "#ffb52e"] },
	"Dyersville": { colors: ["#4f9a3a"] },
	"Avenue of the Giants": { colors: ["#1f7a4a", "#8a4426"] },
	"Mount Shasta": { colors: ["#e8709a", "#7fa8f0"] },
	"Yosemite National Park": { colors: ["#ef7a35"] },
	"Yosemite Valley": { colors: ["#ef7a35"] },
	"Grand Canyon National Park": { colors: ["#c8502a", "#e08a3c"] },
	"Arches National Park": { colors: ["#d4582a"] },
	"Joshua Tree": { colors: ["#c77dff", "#f08a4b"] },
	"Haleakala": { colors: ["#ff8a3d", "#f2557a"] },
	"Alpine Meadows": { colors: ["#2f8fe0"] },
	"Reykjavík": AURORA, "Jökulsárlón": AURORA, "Vik": AURORA, "Akureyri": AURORA,
	"Dublin": { colors: ["#169b62", "#ff883e"] },
	"Cork": { colors: ["#169b62"] }, "Galway": { colors: ["#169b62"] },
	"London": { colors: ["#d7263d", "#2a4fa8"] },
	"Edinburgh": { colors: ["#2468c0"] },
	"Amsterdam": { colors: ["#ff7a1a"] },
	"Rome": { colors: ["#1f9a57", "#d7263d"] }, "Florence": { colors: ["#1f9a57", "#d7263d"] }, "Venice": { colors: ["#1f9a57", "#d7263d"] }, "Milan": { colors: ["#1f9a57", "#d7263d"] },
	"Barcelona": { colors: ["#a50044", "#2a4fa8"] }, "Madrid": { colors: ["#d7263d", "#e8ab00"] },
	"Lisbon": { colors: ["#1f8a4c", "#d7263d"] },
	"Athens": { colors: ["#2f7fd6"] }, "Santorini": { colors: ["#2f7fd6"] },
	"Istanbul": { colors: ["#d7263d"] },
	"Marrakech": { colors: ["#c8452c", "#1f8a5a"] },
	"Tokyo": { colors: ["#ff4b2b"], at: [35.6586, 139.7454] }, // Tokyo Tower
	"Kyoto": { colors: ["#f0461f"] },
	"Seoul": { colors: ["#d7364f", "#2b5fc0"] },
	"Taipei": { colors: ["#12a07c"], at: [25.0338, 121.5645] },
	"Beijing": { colors: ["#d7263d", "#e8ab00"] }, "Shanghai": { colors: ["#b03fd0", "#2f8fe0"] },
	"Bangkok": { colors: ["#e0a012"] },
	"Agra": { colors: ["#e98ba6"], at: [27.1751, 78.0421] }, // the Taj Mahal at dawn
	"Delhi": { colors: ["#ff9933", "#138808"] }, "Jaipur": { colors: ["#ee6f86"] }, "Mumbai": { colors: ["#ff9933", "#138808"] },
	"Sydney": { colors: ["#12a5c4", "#f2b01e"], at: [-33.8568, 151.2153] }, // the Opera House
	"Rio de Janeiro": { colors: ["#1f9d4d", "#f2c21e"], at: [-22.9519, -43.2105] },
	"Buenos Aires": { colors: ["#5fb0e8"] },
	"Toronto": { colors: ["#d7263d"], at: [43.6426, -79.3871] }, // the CN Tower
	"Vancouver": { colors: ["#1f7fc0", "#1f9a57"] },
	"Havana": { colors: ["#e8508a", "#18a8b8"] },
};
// Everywhere else gets a color of its own that never changes
const OTHERS = ["#e4572e", "#1e96c8", "#2a9d6f", "#b0509e", "#e0a019", "#4f6fd0", "#d8486a", "#12a19a"];
const beamFor = (t: Town): Beam => BEAMS[t.name] ?? { colors: [OTHERS[[...t.name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % OTHERS.length]] };

export const beamSpot = (t: Town) => beamFor(t).at;
export const beamColor = (t: Town) => new THREE.Color(beamFor(t).colors[0]);

const vert = /* glsl */ `
	attribute vec3 iBase, iDir, iColor;
	attribute vec3 iShape; // length, shift sideways in widths, brightness
	uniform float uTime, uSway, uWidest;
	varying vec2 vAt;
	varying vec4 vColor;
	void main() {
		vAt = position.xy;
		vColor = vec4(iColor, iShape.z);
		// About as wide on screen from anywhere, and never wider than uWidest on the ground
		float wide = min(distance(cameraPosition, iBase) * 0.011, uWidest);
		vec3 p = iBase + iDir * iShape.x * position.y;
		vec3 side = normalize(cross(iDir, cameraPosition - p) + 1e-7);
		p += side * wide * (position.x + iShape.y + uSway * 1.6 * position.y * sin(position.y * 8.0 - uTime * 0.9));
		gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
	}
`;
const frag = /* glsl */ `
	uniform float uNightly;
	varying vec2 vAt;
	varying vec4 vColor;
	void main() {
		float glow = max(0.0, exp(-vAt.x * vAt.x * 5.0) - 0.0067), core = exp(-vAt.x * vAt.x * 45.0);
		vec3 color = mix(vColor.rgb, vec3(1.0), core * mix(0.12, 0.6, uNightly));
		gl_FragColor = vec4(color, min(1.0, (glow * 0.6 + core * 0.4) * mix(1.35, 1.0, uNightly)) * pow(clamp(1.0 - vAt.y, 0.0, 1.0), 1.2) * vColor.a);
	}
`;

export function createBeams(towns: Town[], palette: Palette, widest: number) {
	const beams = towns.map(beamFor), total = beams.reduce((n, b) => n + b.colors.length, 0);
	const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	const plane = new THREE.PlaneGeometry(2, 1, 1, 24).translate(0, 0.5, 0), geo = new THREE.InstancedBufferGeometry();
	geo.index = plane.index;
	geo.setAttribute("position", plane.attributes.position);
	const slot = (name: string) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3); geo.setAttribute(name, a); return a; };
	const base = slot("iBase"), dir = slot("iDir"), tint = slot("iColor"), shape = slot("iShape");
	const first: number[] = [], c = new THREE.Color();
	beams.reduce((n, b) => { first.push(n); b.colors.forEach((hex, j) => c.set(hex).toArray(tint.array, (n + j) * 3)); return n + b.colors.length; }, 0);
	const uTime = { value: 0 };
	const mat = new THREE.ShaderMaterial({
		vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false, side: THREE.DoubleSide,
		uniforms: { uTime, uSway: palette.uSway, uNightly: palette.uNightly, uWidest: { value: widest } },
	});
	const mesh = new THREE.Mesh(geo, mat);
	mesh.frustumCulled = false;
	mesh.renderOrder = 3;
	const d = new THREE.Vector3();
	return {
		mesh,
		// `lit` runs from 0, not visited, to 1
		place(i: number, at: THREE.Vector3, up: THREE.Vector3, east: THREE.Vector3, north: THREE.Vector3, long: number, lit: number, time: number) {
			const { colors, way } = beams[i], n = colors.length, t = still ? 0 : time;
			uTime.value = t;
			for (let j = 0; j < n; j++) {
				const k = first[i] + j, mid = j - (n - 1) / 2;
				let lean = 0, turn = 0, shift = mid * 0.9, tall = 1;
				if (way === "twin") shift = mid * 2.4;
				if (way === "fan") { shift = 0; lean = Math.abs(mid) * 0.34 + 0.08 * Math.sin(t * 0.7 + j * 2); turn = (mid < 0 ? Math.PI : 0) + 0.5 * Math.sin(t * 0.3); }
				if (way === "sweep") { shift = 0; if (j) { lean = 1.25; turn = t * 0.6 + j * Math.PI; tall = 0.8; } }
				if (way === "aurora") { shift = mid * 1.3 + 0.5 * Math.sin(t * 0.5 + j); tall = 0.75 + 0.25 * Math.sin(t * 0.8 + j * 1.9); }
				d.copy(up).multiplyScalar(Math.cos(lean)).addScaledVector(east, Math.sin(lean) * Math.cos(turn)).addScaledVector(north, Math.sin(lean) * Math.sin(turn));
				at.toArray(base.array, k * 3);
				d.toArray(dir.array, k * 3);
				shape.setXYZ(k, long * tall * (0.3 + 0.7 * lit), shift, 0.4 + 0.6 * lit);
			}
		},
		hide(i: number) { for (let j = 0; j < beams[i].colors.length; j++) shape.setXYZ(first[i] + j, 0, 0, 0); },
		commit() { base.needsUpdate = dir.needsUpdate = shape.needsUpdate = true; },
		dispose() { geo.dispose(); plane.dispose(); mat.dispose(); },
	};
}
