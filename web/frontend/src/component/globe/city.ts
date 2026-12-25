import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { beamFor, createBeams } from "./beams";
import { createModels, landmarkSize, landmarkTurn, modelSpot } from "./models";
import { toLatLng, toVec, treeline, type Town } from "./planet";
import type { Palette } from "./themes";
import type { BuiltTile, TileRequest } from "./cityWorker";

/* Real cities at true scale, in meters, drawn over the globe when the camera comes close.
   x is east, y is up and z is south of an anchor that follows the camera. */

const AROUND = 6371008.8;
const NEAR_Z = 14, FAR_Z = 11;
const RAD = Math.PI / 180;

export interface CityFrame {
	pos: THREE.Vector3; // the ground point in view, as a unit vector
	heading: THREE.Vector3;
	dist: number; // meters from there to the camera
	tilt: number; // radians from straight down
	fov: number;
	aspect: number;
	time: number;
	sun: THREE.Vector3; // toward the sun, in globe space
	lit: number[]; // how brightly each town's beam shines
}

interface Tile { z: number; x: number; y: number; fine: boolean; group: THREE.Group; built: BuiltTile; drop(): void }

export function createCity(small: boolean, towns: Town[], woodsAt: (lat: number, lng: number) => number, palette: Palette) {
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(50, 1, 1, 90000);
	const root = new THREE.Group();
	scene.add(root);
	const RINGS = small ? 1 : 2, workers = Array.from({ length: small ? 1 : 3 }, () => new Worker(new URL("./cityWorker.ts", import.meta.url), { type: "module" }));

	/* Shared looks: haze with distance, a soft outer edge that shows the globe behind, lights at night */
	const u = {
		uFocus: { value: new THREE.Vector3() }, uEye: { value: new THREE.Vector3() }, uEdge: { value: 30000 }, uTreeline: { value: 3000 }, uClock: { value: 0 }, ...palette.uniforms, uSway: palette.uSway, uNightly: palette.uNightly,
		uHole: { value: new THREE.Vector4() }, uLoaded: { value: new Float32Array(25) },
	};
	// Surrealist buildings lean and sway more the taller they are
	const swayHead = `uniform float uSway, uClock;
		vec3 swayed(vec3 p) {
			float high = p.y * 0.1, k = uSway * 16.0 * smoothstep(4.0, 150.0, high);
			p.x += sin(high * 0.035 + p.z * 0.0009 + uClock * 0.35) * k * 10.0;
			p.z += cos(high * 0.029 + p.x * 0.0011 + uClock * 0.28) * k * 10.0;
			return p;
		}`;
	const dress = (mat: THREE.MeshStandardMaterial, vertexHead: string, vertexBody: string, head: string, color: string, glow: string) => {
		mat.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, u);
			s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\nvarying vec3 vAt;\n${swayHead}\n${vertexHead}`)
				.replace("#include <project_vertex>", `#include <project_vertex>
					vec4 at = vec4(transformed, 1.0);
					#ifdef USE_INSTANCING
						at = instanceMatrix * at;
					#endif
					vAt = (modelMatrix * at).xyz;\n${vertexBody}`);
			s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>
					varying vec3 vAt;
					uniform vec3 uFocus, uEye, uPaper, uLand, uWood, uRock, uSnow, uWater, uInk, uRoad, uWall, uPane, uLight;
					uniform float uEdge, uNightly, uClock, uTreeline;
					float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
					${head}`)
				.replace("#include <map_fragment>", `#include <map_fragment>\n${color}`)
				.replace("#include <emissivemap_fragment>", glow)
				.replace("#include <dithering_fragment>", `
					float far = distance(vAt, uEye);
					float keep = 1.0 - smoothstep(0.55, 1.0, distance(vAt.xz, uFocus.xz) / uEdge);
					gl_FragColor = vec4(mix(gl_FragColor.rgb, uPaper, 1.0 - exp(-pow(far / 34000.0, 1.3))) * keep, keep);`);
		};
		return mat;
	};
	const groundHead = `
		uniform vec4 uHole; uniform float uLoaded[25];
		varying float vFlat;
		float wetness, road;
		float soft(vec2 p) {
			vec2 i = floor(p), f = fract(p); f *= f * (3.0 - 2.0 * f);
			return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
		}`;
	const groundColor = (far: boolean) => `
		${far ? `// Leave out ground that a finer tile already covers
		vec2 cell = floor((vAt.xz - uHole.xy) / uHole.z) + ${RINGS}.0;
		if (cell.x >= 0.0 && cell.y >= 0.0 && cell.x < 5.0 && cell.y < 5.0 && uLoaded[int(cell.x + cell.y * 5.0)] > 0.5) discard;` : ""}
		// Only water is painted blue, and only asphalt leans purple
		wetness = smoothstep(0.03, 0.09, diffuseColor.b - diffuseColor.r);
		road = smoothstep(0.002, 0.006, min(diffuseColor.r, diffuseColor.b) - diffuseColor.g) * (1.0 - wetness);
		// The painted map only says what is where. The style decides the colors
		float bright = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)), green = smoothstep(0.012, 0.034, diffuseColor.g - diffuseColor.r);
		vec3 ground = mix(uLand * clamp(pow(bright / 0.36, 0.35), 0.86, 1.14), uWood * (0.9 + bright * 0.6), green);
		ground = mix(ground, uSnow, smoothstep(0.7, 0.85, bright));
		// Bare rock on steep and high ground, then snow where it can lie
		float rough = soft(vAt.xz * 0.004) * 0.6 + soft(vAt.xz * 0.017) * 0.4, high = vAt.y - uTreeline + (rough - 0.5) * 500.0;
		ground = mix(ground, uRock * (0.88 + rough * 0.24), max(smoothstep(0.80, 0.62, vFlat + (rough - 0.5) * 0.12), smoothstep(-150.0, 200.0, high) * 0.8));
		ground = mix(ground, uSnow, smoothstep(150.0, 650.0, high) * smoothstep(0.55, 0.74, vFlat + (rough - 0.5) * 0.2));
		diffuseColor.rgb = mix(mix(ground, uRoad, road), uWater, wetness);
		diffuseColor.rgb *= 1.0 + (hash21(floor(vAt.xz * 0.6)) - 0.5) * 0.10 * (1.0 - wetness) * (1.0 - smoothstep(300.0, 1500.0, distance(vAt, uEye)));`;
	const groundGlow = `totalEmissiveRadiance += uNightly * road * uLight * 0.10 * (0.35 + 0.65 * pow(0.5 + 0.5 * sin(vAt.x * 0.18) * sin(vAt.z * 0.18), 2.0));`;
	const groundLook = (map: THREE.Texture, far: boolean) => {
		const mat = dress(new THREE.MeshStandardMaterial({ map, roughness: 1 }), "varying float vFlat;", "vFlat = normalize(normal * vec3(1.0, 1.6, 1.0)).y;", groundHead, groundColor(far), groundGlow);
		const inner = mat.onBeforeCompile;
		mat.onBeforeCompile = (s, r) => {
			inner.call(mat, s, r);
			s.fragmentShader = s.fragmentShader.replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(1.0, 0.45, wetness);")
				.replace("#include <normal_fragment_maps>", `
					vec3 chop = vec3(0.0);
					vec2 rip = vAt.xz * 0.021;
					// Waves of a few sizes, each turned and drifting its own way so no pattern shows
					for (int i = 0; i < 4; i++) {
						vec2 at = rip + uClock * vec2(0.22, 0.13);
						chop.xz += (vec2(soft(at + 0.15), soft(at + vec2(31.0, 17.0))) - 0.5) * 2.4;
						rip = mat2(1.32, 1.51, -1.51, 1.32) * rip + 7.3;
					}
					normal = normalize(normal + (viewMatrix * vec4(chop, 0.0)).xyz * 0.022 * wetness * (1.0 - smoothstep(400.0, 3000.0, distance(vAt, uEye))));`);
		};
		mat.customProgramCacheKey = () => (far ? "ground-far" : "ground-near");
		return mat;
	};
	const buildingLook = dress(new THREE.MeshStandardMaterial({ roughness: 0.85 }),
		"attribute vec4 aColor; attribute vec2 aWall; varying vec4 vTint; varying vec2 vWall; varying float vRoof;",
		"vTint = aColor; vWall = aWall * 0.1; vRoof = normal.y;",
		"varying vec4 vTint; varying vec2 vWall; varying float vRoof; float pane, lit;",
		`// Windows: floors 3.4 m apart, bays that vary by building, and towers that are nearly all glass
		float glass = step(0.5, vTint.a), seed = fract(vTint.a * 2.0);
		// White model buildings, except the few with a strong warm color of their own, like the Golden Gate
		float bold = smoothstep(0.28, 0.45, max(vTint.r, max(vTint.g, vTint.b)) - min(vTint.r, min(vTint.g, vTint.b))) * step(vTint.b, vTint.r);
		diffuseColor.rgb = mix(uWall * (0.93 + 0.1 * seed), pow(vTint.rgb, vec3(2.2)) * (1.0 - uNightly * 0.35), bold);
		vec2 bay = vec2(mix(2.2 + seed * 1.6, 1.6, glass), 3.4), w = vec2(vWall.x, vWall.y - 5.0) / bay;
		vec2 blur = fwidth(w) + 0.0001, half_ = mix(vec2(0.24 + seed * 0.1, 0.26), vec2(0.44, 0.40), glass);
		vec2 off = abs(fract(w) - 0.5), edge = 1.0 - smoothstep(half_ - blur * 0.5, half_ + blur * 0.5, off);
		float share = 4.0 * half_.x * half_.y;
		pane = mix(edge.x * edge.y, share, smoothstep(0.35, 0.9, max(blur.x, blur.y))) * (1.0 - step(0.5, vRoof)) * step(0.0, w.y);
		lit = step(0.62, hash21(floor(w) + floor(seed * 97.0)));
		lit = mix(lit, 0.14 + 0.12 * seed, smoothstep(0.35, 0.9, max(blur.x, blur.y)));
		diffuseColor.rgb = mix(diffuseColor.rgb, uPane, pane * mix(0.6, 0.75, glass));
		// Streets get less sky than roofs
		diffuseColor.rgb *= mix(0.78 + 0.22 * smoothstep(0.0, 22.0, vWall.y - 5.0), 1.0, step(0.5, vRoof));`,
		"totalEmissiveRadiance += uNightly * pane * lit * uLight * 0.62;");
	const paned = buildingLook.onBeforeCompile;
	buildingLook.onBeforeCompile = (s, r) => {
		paned.call(buildingLook, s, r);
		s.vertexShader = s.vertexShader.replace("#include <begin_vertex>", "vec3 transformed = swayed(position);");
		s.fragmentShader = s.fragmentShader.replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(0.95, 0.35, pane);");
	};
	buildingLook.customProgramCacheKey = () => "building";
	const shadowLook = new THREE.MeshDepthMaterial();
	shadowLook.onBeforeCompile = (s) => {
		Object.assign(s.uniforms, u);
		s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${swayHead}`).replace("#include <begin_vertex>", "vec3 transformed = swayed(position);");
	};
	const treeLook = dress(new THREE.MeshStandardMaterial({ roughness: 1 }), "uniform vec3 uEye; varying float vPick, vTrunk;",
		"vPick = fract(instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.73); vTrunk = step(length(position.xz), 0.03) * step(position.y, 0.31);", "varying float vPick, vTrunk;",
		"diffuseColor.rgb = mix(uWood * mix(0.58, 0.86, vPick), vec3(0.24, 0.11, 0.07), step(0.5, vTrunk));", "");
	const grown = treeLook.onBeforeCompile;
	treeLook.onBeforeCompile = (s, r) => {
		grown.call(treeLook, s, r);
		// Trees right by the camera shrink away, so none blocks the view
		s.vertexShader = s.vertexShader.replace("#include <begin_vertex>", "vec3 transformed = position * smoothstep(50.0, 170.0, distance((modelMatrix * instanceMatrix[3]).xyz, uEye));");
	};
	treeLook.customProgramCacheKey = () => "tree";
	const treeGeo = new THREE.IcosahedronGeometry(1, small ? 0 : 1).scale(0.85, 1, 0.85).translate(0, 0.8, 0);

	// Conifers are a meter tall here and scaled to size: three tiers on a bare trunk
	const tiers = [[0.13, 0.42, 0.40], [0.105, 0.36, 0.62], [0.07, 0.30, 0.85]].map(([r, h, y]) => new THREE.ConeGeometry(r, h, 6, 1, true).translate(0, y, 0));
	const firGeo = mergeGeometries([...tiers, new THREE.CylinderGeometry(0.014, 0.022, 0.3, 5, 1, true).translate(0, 0.15, 0)]);

	/* Light */
	const sun = new THREE.DirectionalLight("#fffaf2", 2.7), sky = new THREE.HemisphereLight("#f4f8ff", "#b9c0cc", 1.6);
	const mapSize = small ? 1536 : 4096;
	scene.environmentIntensity = 0.1;
	sun.castShadow = true;
	sun.shadow.mapSize.set(mapSize, mapSize);
	sun.shadow.bias = -0.0004;
	sun.shadow.normalBias = 0.6;
	scene.add(sun, sun.target, sky);

	const beams = createBeams(towns, palette, 70), beamAt = towns.map((t) => { const at = beamFor(t)?.at; return at ? toVec(...at) : t.pos; });
	const EAST = new THREE.Vector3(1, 0, 0), NORTH = new THREE.Vector3(0, 0, -1);
	const modelSun = { value: new THREE.Vector3(0, 1, 0) }, models = createModels(towns, palette, modelSun, true);
	const modelAt = towns.map((t) => { const at = modelSpot(t); return at && toVec(...at); });
	// The way each one faces, as its own east and north
	const facing = towns.map((t) => { const a = landmarkTurn(t) * RAD; return [new THREE.Vector3(Math.cos(a), 0, Math.sin(a)), new THREE.Vector3(Math.sin(a), 0, -Math.cos(a))]; });
	scene.add(beams.mesh, models.group);

	const tmp = new THREE.Vector3();
	/* The anchor: tile spots are kept in Mercator, scaled so meters are true here */
	let anchor: { x: number; y: number; cos: number } | null = null;
	const mercator = (d: THREE.Vector3) => {
		const { lat, lng } = toLatLng(d);
		return { x: (lng + 180) / 360, y: (1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2, cos: Math.cos(lat * RAD) };
	};
	const latAt = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / RAD;
	const meters = () => 2 * Math.PI * AROUND * anchor!.cos;
	const toLocal = (d: THREE.Vector3, out: THREE.Vector3) => {
		const m = mercator(d);
		return out.set((m.x - anchor!.x) * meters(), 0, (m.y - anchor!.y) * meters());
	};

	const tiles = new Map<string, Tile>(), waiting = new Map<string, number>(), failed = new Map<string, number>();
	const spot = (t: { z: number; x: number; y: number; group: THREE.Group; built: BuiltTile }) => {
		const n = 2 ** t.z, size = meters() / n;
		t.group.position.set((t.x / n - anchor!.x) * meters(), 0, (t.y / n - anchor!.y) * meters());
		t.group.scale.set(size / t.built.span, 1, size / t.built.span);
	};
	const raise = (b: BuiltTile) => {
		// A skirt around the edge hides hairline gaps between tiles
		const g = b.grid, n = g + 2, p = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), nor = new Float32Array(n * n * 3), idx: number[] = [], pitch = b.span / (g - 1);
		const h = (x: number, y: number) => b.heights[Math.min(g - 1, Math.max(0, y)) * g + Math.min(g - 1, Math.max(0, x))];
		for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
			const x = Math.min(g - 1, Math.max(0, i - 1)), y = Math.min(g - 1, Math.max(0, j - 1)), k = j * n + i, skirt = x !== i - 1 || y !== j - 1;
			p.set([(x / (g - 1)) * b.span, b.heights[y * g + x] - (skirt ? b.span * 0.02 : 0), (y / (g - 1)) * b.span], k * 3);
			uv.set([x / (g - 1), y / (g - 1)], k * 2);
			tmp.set((h(x - 1, y) - h(x + 1, y)) / (2 * pitch), 0.7, (h(x, y - 1) - h(x, y + 1)) / (2 * pitch)).normalize().toArray(nor, k * 3);
			if (i < n - 1 && j < n - 1) idx.push(k, k + n, k + 1, k + 1, k + n, k + n + 1);
		}
		const geo = new THREE.BufferGeometry();
		geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
		geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
		geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
		geo.setIndex(idx);
		return geo;
	};
	const accept = (b: BuiltTile, z: number, x: number, y: number, fine: boolean) => {
		const group = new THREE.Group(), drops: (() => void)[] = [];
		const map = new THREE.Texture(b.image);
		map.flipY = false;
		map.colorSpace = THREE.SRGBColorSpace;
		map.anisotropy = 8;
		map.needsUpdate = true;
		const geo = raise(b), look = groundLook(map, z === FAR_Z), ground = new THREE.Mesh(geo, look);
		ground.receiveShadow = z === NEAR_Z;
		group.add(ground);
		drops.push(() => { geo.dispose(); look.dispose(); map.dispose(); b.image?.close(); });
		if (b.index) {
			const bg = new THREE.BufferGeometry();
			bg.setAttribute("position", new THREE.BufferAttribute(b.position!, 4));
			bg.setAttribute("normal", new THREE.BufferAttribute(b.normal!, 4, true));
			bg.setAttribute("aColor", new THREE.BufferAttribute(b.color!, 4, true));
			bg.setAttribute("aWall", new THREE.BufferAttribute(b.wall!, 2));
			bg.setIndex(new THREE.BufferAttribute(b.index, 1));
			const mesh = new THREE.Mesh(bg, buildingLook);
			mesh.scale.setScalar(0.1);
			mesh.customDepthMaterial = shadowLook;
			mesh.position.y = level(b);
			mesh.castShadow = fine;
			mesh.receiveShadow = true;
			group.add(mesh);
			drops.push(() => bg.dispose());
		}
		if (b.trees?.length) {
			const mesh = new THREE.InstancedMesh(b.firs ? firGeo : treeGeo, treeLook, b.trees.length / 4), m = new THREE.Matrix4();
			for (let i = 0; i < mesh.count; i++) {
				const s = b.trees[i * 4 + 3], wide = b.firs ? s : s * 0.8;
				mesh.setMatrixAt(i, m.makeScale(wide, s, wide).setPosition(b.trees[i * 4], b.trees[i * 4 + 1], b.trees[i * 4 + 2]));
			}
			mesh.castShadow = mesh.receiveShadow = true;
			group.add(mesh);
			drops.push(() => mesh.dispose());
		}
		const key = `${z}/${x}/${y}`;
		tiles.get(key)?.drop();
		const t: Tile = { z, x, y, fine, group, built: b, drop: () => { root.remove(group); drops.forEach((d) => d()); tiles.delete(key); } };
		spot(t);
		root.add(group);
		tiles.set(key, t);
		restless = true;
	};
	const heightIn = (b: BuiltTile, px: number, py: number) => {
		const g = b.grid - 1, x = Math.min(0.99999, Math.max(0, px)) * g, y = Math.min(0.99999, Math.max(0, py)) * g;
		const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * b.grid + x0;
		return (b.heights[i] * (1 - fx) + b.heights[i + 1] * fx) * (1 - fy) + (b.heights[i + b.grid] * (1 - fx) + b.heights[i + b.grid + 1] * fx) * fy;
	};
	const level = (b: BuiltTile) => heightIn(b, 0.5, 0.5);
	const groundAt = (d: THREE.Vector3) => {
		const m = mercator(d);
		for (const z of [NEAR_Z, FAR_Z]) {
			const n = 2 ** z, t = tiles.get(`${z}/${Math.floor(m.x * n)}/${Math.floor(m.y * n)}`);
			if (t) return heightIn(t.built, (m.x * n) % 1, (m.y * n) % 1);
		}
		return 0;
	};

	let restless = true, clock = 0, busy = 0;
	const wants = new Map<string, TileRequest & { fine: boolean; order: number }>();
	workers.forEach((w) => {
		w.onmessage = (e: MessageEvent<BuiltTile>) => {
			const b = e.data, [z, x, y, f] = b.key.split("/").map(Number);
			busy--;
			waiting.delete(b.key);
			if (b.failed) failed.set(b.key, performance.now());
			else if (wants.has(b.key) && anchor) accept(b, z, x, y, f === 1);
			else b.image?.close();
			feed();
		};
	});
	const idle = () => busy < workers.length * 2;
	let turn = 0;
	const feed = () => {
		for (const w of [...wants.values()].sort((a, b) => a.order - b.order)) {
			if (!idle()) return;
			const have = tiles.get(`${w.z}/${w.x}/${w.y}`);
			if (waiting.has(w.key) || (have && have.fine === w.fine) || performance.now() - (failed.get(w.key) ?? -1e9) < 15000) continue;
			waiting.set(w.key, 1);
			busy++;
			workers[turn++ % workers.length].postMessage(w satisfies TileRequest);
		}
	};
	const choose = (d: THREE.Vector3, dist: number) => {
		const m = mercator(d);
		wants.clear();
		const ask = (z: number, rings: number, extra: number) => {
			const n = 2 ** z, cx = Math.floor(m.x * n), cy = Math.floor(m.y * n);
			for (let j = -rings; j <= rings; j++) for (let i = -rings; i <= rings; i++) {
				const x = (cx + i + n) % n, y = cy + j, ring = Math.max(Math.abs(i), Math.abs(j));
				if (y < 0 || y >= n) continue;
				const fine = z === NEAR_Z && ring <= (small ? 0 : 1) && dist < 9000;
				const key = `${z}/${x}/${y}/${fine ? 1 : 0}`;
				wants.set(key, { key, z, x, y, fine, detail: fine, px: fine && !small ? 2048 : 1024, trees: fine ? (small ? 1500 : 6000) : 0, woods: [0, 1, 2, 3].map((k) => woodsAt(latAt((y + (k >> 1)) / n), ((x + (k & 1)) / n) * 360 - 180)), order: extra + Math.hypot(i, j) });
			}
		};
		ask(FAR_Z, 2, 0);
		if (dist < 24000) ask(NEAR_Z, RINGS, 1.5);
		const keep = new Set([...wants.values()].map((w) => `${w.z}/${w.x}/${w.y}`));
		for (const [key, t] of tiles) if (!keep.has(key)) t.drop();
		feed();
	};

	const up = new THREE.Vector3(0, 1, 0), focus = new THREE.Vector3(), ahead = new THREE.Vector3(), north = new THREE.Vector3(), east = new THREE.Vector3(), light = new THREE.Vector3();
	let floor = 0, ready = 0, lastTime = 0, seen = "";

	return {
		scene, camera, groundAt,
		get ready() { return ready; },
		get tiles() { return { shown: tiles.size, waiting: waiting.size }; },
		// Where a spot on the globe lands on screen, from -1 to 1
		project(d: THREE.Vector3, lift: number, out: THREE.Vector3) { toLocal(d, out); out.y = groundAt(d) + lift; return out.project(camera); },
		update(f: CityFrame) {
			const dt = Math.min(0.1, Math.max(0, f.time - lastTime));
			lastTime = f.time;
			const m = mercator(f.pos);
			if (!anchor || Math.abs(m.x - anchor.x) * 4e7 > 30000 || Math.abs(m.y - anchor.y) * 4e7 > 30000) {
				anchor = m;
				for (const t of tiles.values()) spot(t);
				restless = true;
			}
			clock -= dt;
			if (clock <= 0) { clock = 0.25; choose(f.pos, f.dist); }
			const n = 2 ** FAR_Z, here = tiles.has(`${FAR_Z}/${Math.floor(m.x * n)}/${Math.floor(m.y * n)}`);
			ready = THREE.MathUtils.damp(ready, here ? 1 : 0, here ? 3 : 20, dt);

			/* The same view as the globe camera, in meters */
			toLocal(f.pos, focus);
			const ground = groundAt(f.pos);
			floor = Math.abs(ground - floor) > 800 ? ground : THREE.MathUtils.damp(floor, ground, 5, dt);
			focus.y = floor;
			east.crossVectors(up, f.pos).normalize();
			north.crossVectors(f.pos, east);
			ahead.set(f.heading.dot(east), 0, -f.heading.dot(north)).normalize();
			camera.position.copy(focus).addScaledVector(up, Math.cos(f.tilt) * f.dist).addScaledVector(ahead, -Math.sin(f.tilt) * f.dist);
			camera.up.copy(ahead).multiplyScalar(Math.cos(f.tilt)).addScaledVector(up, Math.sin(f.tilt));
			camera.lookAt(focus);
			camera.fov = f.fov; camera.aspect = f.aspect;
			camera.near = Math.max(1, f.dist * 0.03);
			camera.updateProjectionMatrix();
			camera.updateMatrixWorld();

			/* The globe's own sun, night and day; the palette does the rest */
			light.set(f.sun.dot(east), f.sun.dot(f.pos), -f.sun.dot(north));
			light.normalize();
			const reach = THREE.MathUtils.clamp(f.dist * 1.5, 500, 5200), texel = (reach * 2) / mapSize;
			tmp.copy(focus).addScaledVector(ahead, reach * 0.35);
			tmp.set(Math.round(tmp.x / texel / 8) * texel * 8, focus.y, Math.round(tmp.z / texel / 8) * texel * 8);
			sun.target.position.copy(tmp);
			sun.position.copy(tmp).addScaledVector(light, 9000);
			const cam = sun.shadow.camera;
			cam.left = cam.bottom = -reach; cam.right = cam.top = reach; cam.near = 1000; cam.far = 17000;
			cam.updateProjectionMatrix();
			sun.castShadow = f.dist < 14000;
			// Shadows only need redrawing when something moved
			const now = [tmp.x, tmp.y, tmp.z, reach, light.x, light.y].map((v) => v.toFixed(1 + Number(Math.abs(v) < 2) * 2)).join();
			sun.shadow.autoUpdate = false;
			if (restless || now !== seen || palette.uSway.value > 0.01) { sun.shadow.needsUpdate = true; restless = false; seen = now; }

			beamAt.forEach((at, i) => {
				if (at.dot(f.pos) < 0.99998) { beams.hide(i); return; } // beyond 40 km
				toLocal(at, tmp).y = groundAt(at);
				beams.place(i, tmp, up, EAST, NORTH, 2600, f.lit[i], f.time);
			});
			beams.commit();
			modelSun.value.copy(light);
			modelAt.forEach((at, i) => {
				if (!at || at.dot(f.pos) < 0.99998) { models.hide(i); return; }
				toLocal(at, tmp).y = groundAt(at);
				models.place(i, tmp, up, facing[i][0], facing[i][1], landmarkSize(towns[i], f.dist), f.time);
			});

			u.uFocus.value.copy(focus); u.uEye.value.copy(camera.position);
			u.uTreeline.value = treeline(toLatLng(f.pos).lat);
			u.uEdge.value = (meters() / n) * 2;
			u.uClock.value = f.time;
			const nn = 2 ** NEAR_Z, cx = Math.floor(m.x * nn), cy = Math.floor(m.y * nn), size = meters() / nn;
			u.uHole.value.set((cx / nn - anchor.x) * meters(), (cy / nn - anchor.y) * meters(), size, 0);
			for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) u.uLoaded.value[i + j * 5] = tiles.has(`${NEAR_Z}/${(cx + i - RINGS + nn) % nn}/${cy + j - RINGS}`) ? 1 : 0;
		},
		// Give the memory back once the camera has left
		rest() { wants.clear(); for (const t of [...tiles.values()]) t.drop(); anchor = null; ready = 0; },
		dispose() {
			this.rest();
			beams.dispose(); models.dispose();
			workers.forEach((w) => w.terminate());
			buildingLook.dispose(); shadowLook.dispose(); treeLook.dispose(); treeGeo.dispose(); firGeo.dispose(); sun.dispose(); sky.dispose();
		},
	};
}

export type City = ReturnType<typeof createCity>;
