import * as THREE from "three";
import type { Town } from "./planet";
import type { Palette } from "./themes";

/* A few cities have a beam of light that stands for something there, after the purple one
   Sacramento sends up when the Kings win. It is dim until someone visits, then shoots up. */

interface Beam {
	colors: string[]; // one ray each, side by side
	way?: "twin" | "fan" | "sweep" | "aurora";
	at?: [number, number]; // where it stands in the city, if not at the town's own spot
	what: string; // what it stands for, shown on the town's card
}

const BEAMS: Record<string, Beam> = {
	"Sacramento": { colors: ["#6a2cc9"], at: [38.5802, -121.4997], what: "Kings purple, from Golden 1 Center" },
	"San Francisco": { colors: ["#f04a1d"], at: [37.7899, -122.3969], what: "Golden Gate orange, from Salesforce Tower" },
	"Los Angeles": { colors: ["#fdb927", "#7a3fb0", "#fdb927"], way: "fan", at: [34.043, -118.2673], what: "Lakers purple and gold, from their arena" },
	"Las Vegas": { colors: ["#ff3fa4", "#ffb52e", "#18b9e0"], way: "fan", at: [36.0955, -115.1761], what: "Neon lights, from the Luxor" },
	"Seattle": { colors: ["#1f9d6b", "#2b6cb0"], at: [47.6205, -122.3493], what: "Evergreen and Puget Sound blue, from the Space Needle" },
	"Chicago": { colors: ["#41b6e6", "#e4002b", "#41b6e6"], at: [41.8789, -87.6359], what: "The city flag, from Willis Tower" },
	"New York": { colors: ["#4f86ff", "#4f86ff"], way: "twin", at: [40.7115, -74.0134], what: "The Tribute in Light, over Lower Manhattan" },
	"New Orleans": { colors: ["#6b2fa0", "#1f9d55", "#e0a919"], what: "Mardi Gras purple, green and gold" },
	"Paris": { colors: ["#e39a12", "#f0b83c", "#f0b83c"], way: "sweep", at: [48.8584, 2.2945], what: "The Eiffel Tower's searchlights" },
	"Reykjavík": { colors: ["#2fd08a", "#35c7b0", "#5b8def", "#9a62e0", "#2fd08a"], way: "aurora", what: "The northern lights" },
	"Tokyo": { colors: ["#ff4b2b"], at: [35.6586, 139.7454], what: "Tokyo Tower orange" },
	"Rio de Janeiro": { colors: ["#1f9d4d", "#f2c21e"], at: [-22.9519, -43.2105], what: "Brazil's green and yellow, from Christ the Redeemer" },
};

export const beamFor = (t: Town): Beam | undefined => BEAMS[t.name];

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
	const beams = towns.map((t) => beamFor(t) ?? { colors: [], way: undefined }), total = beams.reduce((n, b) => n + b.colors.length, 0);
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
