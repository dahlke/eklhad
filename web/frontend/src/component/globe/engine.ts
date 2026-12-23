import * as THREE from "three";
import { R, KM, biomeAt, landSampler, makeHeight, noise, turnToward, type Biome, type Town, type Trip } from "./planet";
import { themeFor } from "./themes";
import { createEarth, type Earth } from "./earth";
import { filmFrag } from "./earthShaders";
import { paintFrag, paintVert, routeFrag, routeVert, skyFrag, skyVert, worldFrag, worldVert } from "./shaders";

export interface GlobeState {
	near: number | null; // town under the saucer
	target: { town: number | null; km: number } | null;
	planetView: boolean;
	touring: boolean;
	pace: number; // index into PACES
	height: number; // index into HEIGHTS
}

interface Options {
	towns: Town[];
	trips: Trip[];
	found: Set<number>;
	art: string;
	dark: boolean;
	onState: (s: GlobeState) => void;
	onFound: (town: number) => void;
	badgeFor: (t: Town) => string | undefined;
}

// Speeds the visitor can pick, as a share of the cruising speed
export const PACES = [["Stopped", 0], ["Slow", 0.4], ["Normal", 1], ["Fast", 2.2]] as const;
const NORMAL = 2;
// Room under the saucer, and how much it and the camera shrink so that low feels low
export const HEIGHTS = [["Low", 0.42, 0.3], ["Medium", 1, 0.6], ["High", 2, 1]] as const;
const TURN = 1; // radians a second at full lock
const NEAR = 3.2; // units from a town that count as visiting it
const IDLE = 25; // seconds without a touch before the tour takes the saucer back
const LINGER = 9; // seconds the tour circles a town
const BIOMES: Biome[] = ["seabed", "sand", "desert", "grass", "jungle", "taiga", "rock", "snow"];

const V = () => new THREE.Vector3();
const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;

async function loadLand() {
	const img = new Image();
	await new Promise((done, fail) => { img.onload = done; img.onerror = fail; img.src = "/static/globe/land.png"; });
	const c = document.createElement("canvas");
	c.width = img.width; c.height = img.height;
	const ctx = c.getContext("2d")!;
	ctx.drawImage(img, 0, 0);
	return landSampler(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
}

function fill(geo: THREE.BufferGeometry, name: string, value: number) {
	geo.setAttribute(name, new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(value), 3));
	return geo;
}

function addBary(geo: THREE.BufferGeometry) {
	const n = geo.attributes.position.count;
	const b = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) b[i * 3 + (i % 3)] = 1;
	geo.setAttribute("aBary", new THREE.BufferAttribute(b, 3));
}

export async function createGlobe(root: HTMLElement, labels: HTMLElement, opts: Options) {
	const { towns, trips, found } = opts;
	const land = await loadLand();
	const small = Math.min(window.innerWidth, window.innerHeight) < 600;

	const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
	root.appendChild(renderer.domElement);
	const scene = new THREE.Scene();
	const toys = new THREE.Group(); // everything the realistic look swaps out
	scene.add(toys);
	const camera = new THREE.PerspectiveCamera(50, 1, 0.2, 2000);

	let theme = themeFor(opts.art);
	const night = { value: opts.dark ? 1 : 0, goal: opts.dark ? 1 : 0 };

	/* Materials share one set of uniforms, so a style change is a handful of assignments */
	const u = {
		uTime: { value: 0 }, uStretch: { value: 1 }, uWobble: { value: 0 }, uWire: { value: 0 }, uNight: { value: 0 }, uSpace: { value: 0 },
		uSunDir: { value: new THREE.Vector3(0, 1, 0) },
		uSun: { value: new THREE.Color() }, uAmbient: { value: new THREE.Color() }, uHaze: { value: new THREE.Color() }, uZenith: { value: new THREE.Color() },
	};
	const material = (...defines: string[]) => new THREE.ShaderMaterial({
		vertexShader: worldVert, fragmentShader: worldFrag, uniforms: u,
		defines: Object.fromEntries(defines.map((d) => [d, ""])),
	});
	const groundMat = material("STICK", "FACETS");
	const waterMat = material("WATER", "STICK", "FACETS");
	const propMat = material("STICK");
	const buildingMat = material("STICK", "BUILDING");
	const freeMat = material(); // the plane, gems and confetti, which ignore the ground
	freeMat.side = THREE.DoubleSide;

	const heightAt = makeHeight(land, towns);

	/* Land */
	const ground = new THREE.IcosahedronGeometry(1, small ? 70 : 92);
	const gp = ground.attributes.position as THREE.BufferAttribute;
	const heights = new Map<number, number>();
	const v = V(), w = V(), a = V(), b = V(), c = V();
	const faceBiome = new Uint8Array(gp.count / 3);
	for (let i = 0; i < gp.count; i++) {
		v.fromBufferAttribute(gp, i).normalize();
		// Every vertex is shared by about six facets; work each one out once
		const key = Math.round((v.x + 1) * 5e4) * 1e10 + Math.round((v.y + 1) * 5e4) * 1e5 + Math.round((v.z + 1) * 5e4);
		let h = heights.get(key);
		if (h === undefined) heights.set(key, h = heightAt(v));
		v.multiplyScalar(R + h);
		gp.setXYZ(i, v.x, v.y, v.z);
	}
	for (let f = 0; f < faceBiome.length; f++) {
		a.fromBufferAttribute(gp, f * 3); b.fromBufferAttribute(gp, f * 3 + 1); c.fromBufferAttribute(gp, f * 3 + 2);
		const h = (a.length() + b.length() + c.length()) / 3 - R;
		faceBiome[f] = BIOMES.indexOf(biomeAt(v.copy(a).add(b).add(c).normalize(), h));
	}
	fill(ground, "aColor", 1);
	addBary(ground);
	const groundMesh = new THREE.Mesh(ground, groundMat);

	/* Sea */
	const sea = new THREE.IcosahedronGeometry(R, small ? 40 : 56);
	const sp = sea.attributes.position as THREE.BufferAttribute;
	const seaDepth = new Float32Array(sp.count);
	for (let i = 0; i < sp.count; i++) {
		v.fromBufferAttribute(sp, i).normalize();
		seaDepth[i] = clamp(-land(Math.asin(v.y) * 57.29578, Math.atan2(-v.z, v.x) * 57.29578) * 1.4, 0, 1);
	}
	fill(sea, "aColor", 1);
	addBary(sea);
	toys.add(groundMesh, new THREE.Mesh(sea, waterMat));

	/* Things that stand on the ground, placed by an upright matrix */
	const m = new THREE.Matrix4(), q = new THREE.Quaternion(), spin = new THREE.Quaternion(), scale = V();
	const UP = new THREE.Vector3(0, 1, 0);
	const place = (dir: THREE.Vector3, height: number, turn: number, sx: number, sy: number, sz: number) => {
		q.setFromUnitVectors(UP, dir).multiply(spin.setFromAxisAngle(UP, turn));
		return m.compose(w.copy(dir).multiplyScalar(R + height), q, scale.set(sx, sy, sz));
	};
	const instanced = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number) => {
		fill(fill(geo, "aColor", 1), "aBary", 1);
		const mesh = new THREE.InstancedMesh(geo, mat, n);
		mesh.frustumCulled = false;
		toys.add(mesh);
		return mesh;
	};

	/* Trees */
	const spots: { dir: THREE.Vector3; h: number; s: number }[] = [];
	const N = small ? 16000 : 26000;
	for (let i = 0; i < N; i++) {
		const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), t = i * 2.39996;
		v.set(r * Math.cos(t), y, r * Math.sin(t));
		const clump = noise(v.x * 9 + 3, v.y * 9, v.z * 9);
		if (clump < 0.5) continue;
		const h = heightAt(v);
		const biome = biomeAt(v, h);
		if (biome !== "grass" && biome !== "jungle" && biome !== "taiga") continue;
		if (towns.some((tn) => tn.pos.dot(v) > Math.cos(1.7 / R))) continue;
		spots.push({ dir: v.clone(), h, s: 0.7 + noise(i * 1.7, 0, 0) * 0.7 });
	}
	const trees = instanced(new THREE.ConeGeometry(0.2, 0.62, 5).translate(0, 0.24, 0), propMat, spots.length);
	spots.forEach((s, i) => trees.setMatrixAt(i, place(s.dir, s.h, i, s.s, s.s, s.s)));

	/* Towns: a few houses for a stopover, a skyline for somewhere lived in */
	type Building = { town: number; tint: number; roof: number };
	const buildings: Building[] = [];
	const boxes: THREE.Matrix4[] = [], roofs: THREE.Matrix4[] = [];
	const ground0 = towns.map((t) => heightAt(t.pos));
	towns.forEach((t, ti) => {
		const n = Math.min(46, Math.round(3 + t.rank + Math.pow(t.places.length, 0.85)));
		const east = V().crossVectors(UP, t.pos).normalize(), north = V().crossVectors(t.pos, east);
		for (let i = 0; i < n; i++) {
			const far = 0.2 * Math.sqrt(i + 0.3), ang = i * 2.39996 + ti;
			const dir = t.pos.clone().multiplyScalar(R).addScaledVector(east, Math.cos(ang) * far).addScaledVector(north, Math.sin(ang) * far).normalize();
			const rnd = noise(ti * 3.1, i * 2.7, 0);
			const tall = (0.16 + rnd * 0.2) + Math.min(1.3, n * 0.035) * Math.max(0, 1 - far / (0.2 * Math.sqrt(n))) ** 1.5;
			const wide = 0.13 + rnd * 0.09;
			boxes.push(place(dir, ground0[ti] - 0.06, ang, wide, tall + 0.06, wide).clone());
			const roof = tall < 0.45 ? roofs.push(place(dir, ground0[ti] + tall, ang + Math.PI / 4, wide, 0.14, wide).clone()) - 1 : -1;
			buildings.push({ town: ti, tint: i, roof });
		}
	});
	const houses = instanced(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), buildingMat, boxes.length);
	const tops = instanced(new THREE.ConeGeometry(0.85, 1, 4).translate(0, 0.5, 0), propMat, roofs.length);
	boxes.forEach((x, i) => houses.setMatrixAt(i, x));
	roofs.forEach((x, i) => tops.setMatrixAt(i, x));

	const tint = new THREE.Color(), grey = new THREE.Color("#8d939c");
	const paintTowns = () => {
		buildings.forEach((bd, i) => {
			const known = found.has(bd.town);
			tint.set(theme.town[bd.tint % theme.town.length]);
			houses.setColorAt(i, known ? tint : tint.lerp(grey, 0.75));
			if (bd.roof >= 0) tops.setColorAt(bd.roof, known ? tint.set(theme.roof) : tint.set(theme.roof).lerp(grey, 0.75));
		});
		houses.instanceColor!.needsUpdate = true;
		if (tops.instanceColor) tops.instanceColor.needsUpdate = true;
	};

	// A spinning gem marks every town not visited yet
	const gems = instanced(new THREE.OctahedronGeometry(0.34).scale(0.75, 1.15, 0.75), freeMat, towns.length);

	// Where Neil is now
	const beamMat = new THREE.MeshBasicMaterial({ color: "#cc0000", transparent: true, opacity: 0.45, depthWrite: false });
	const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 9, 8, 1, true).translate(0, 4.5, 0), beamMat);
	const here = towns.findIndex((t) => t.current);
	const start = Math.max(here, 0);
	if (here >= 0) {
		beam.applyMatrix4(place(towns[here].pos, 0, 0, 1, 1, 1));
		toys.add(beam);
	}

	/* Clouds, kept below the plane so they never hide it */
	const puffs = 5, cloudCount = small ? 70 : 110;
	const clouds = instanced(new THREE.IcosahedronGeometry(1, 0), freeMat, cloudCount * puffs);
	for (let i = 0; i < cloudCount; i++) {
		const y = 1 - (2 * (i + 0.5)) / cloudCount, r = Math.sqrt(1 - y * y), t = i * 2.39996 + noise(i, 0, 0) * 2;
		for (let k = 0; k < puffs; k++) {
			v.set(r * Math.cos(t + (k - 2) * 0.0075 / Math.max(r, 0.2)), y + (noise(i, k * 3, 1) - 0.5) * 0.008, r * Math.sin(t + (k - 2) * 0.0075 / Math.max(r, 0.2))).normalize();
			const s = 0.75 - Math.abs(k - 2) * 0.17;
			clouds.setMatrixAt(i * puffs + k, place(v, 2.1 + noise(i, 5, 0) * 0.5, k, s, s * 0.55, s));
		}
	}

	/* Routes */
	const routePos: number[] = [], routeAlong: number[] = [], routeEnds: number[] = [];
	for (const trip of trips) {
		const from = towns[trip.from].pos, to = towns[trip.to].pos;
		const angle = from.angleTo(to);
		if (angle > 3.1) continue;
		const steps = Math.max(6, Math.ceil(angle * 40));
		const lift = trip.mode === "Plane" ? Math.max(0.8, angle * 8) : 0;
		const axis = V().crossVectors(from, to).normalize();
		for (let i = 0; i < steps; i++) {
			for (const k of [i, i + 1]) {
				v.copy(from).applyAxisAngle(axis, (angle * k) / steps);
				const h = lift ? 0.5 + Math.sin((Math.PI * k) / steps) * lift : Math.max(0, heightAt(v)) + 0.12;
				v.multiplyScalar(R + h);
				routePos.push(v.x, v.y, v.z);
				routeAlong.push((angle * R * k) / steps);
				routeEnds.push(trip.from, trip.to);
			}
		}
	}
	const routeGeo = new THREE.BufferGeometry();
	routeGeo.setAttribute("position", new THREE.Float32BufferAttribute(routePos, 3));
	routeGeo.setAttribute("aAlong", new THREE.Float32BufferAttribute(routeAlong, 1));
	routeGeo.setAttribute("aEnds", new THREE.Float32BufferAttribute(routeEnds, 2));
	const routeMat = new THREE.ShaderMaterial({
		vertexShader: routeVert, fragmentShader: routeFrag, transparent: true, depthWrite: false,
		uniforms: { ...u, uColor: { value: new THREE.Color() }, uOpacity: { value: 0 }, uFocus: { value: -9 } },
	});
	scene.add(new THREE.LineSegments(routeGeo, routeMat));

	/* Sky and stars */
	const sky = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), new THREE.ShaderMaterial({
		vertexShader: skyVert, fragmentShader: skyFrag, uniforms: u, side: THREE.BackSide, depthWrite: false, depthTest: false,
	}));
	sky.frustumCulled = false;
	sky.renderOrder = -2;
	const starPos: number[] = [];
	for (let i = 0; i < 1400; i++) {
		const y = 1 - (2 * (i + 0.5)) / 1400, r = Math.sqrt(1 - y * y), t = noise(i * 7.3, 0, 0) * 60;
		starPos.push(r * Math.cos(t) * 1000, y * 1000, r * Math.sin(t) * 1000);
	}
	const starMat = new THREE.PointsMaterial({ color: "#ffffff", size: 2, sizeAttenuation: false, transparent: true, depthWrite: false });
	const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(starPos, 3)), starMat);
	stars.renderOrder = -1;
	toys.add(sky);
	scene.add(stars);

	/* The saucer: flies toward -Z in its own space */
	const plane = new THREE.Group(), body = new THREE.Group(), rim = new THREE.Group();
	const part = (geo: THREE.BufferGeometry, color: string, parent = body) => {
		const count = geo.attributes.position.count, rgb = new THREE.Color(color), arr = new Float32Array(count * 3);
		for (let i = 0; i < count; i++) rgb.toArray(arr, i * 3);
		geo.setAttribute("aColor", new THREE.BufferAttribute(arr, 3));
		fill(geo, "aBary", 1);
		parent.add(new THREE.Mesh(geo, freeMat));
	};
	const blue = "#58b9f7", red = "#cc0000", white = "#ffffff", dark = "#26303c";
	part(new THREE.CylinderGeometry(0.36, 0.95, 0.2, 12).translate(0, 0.1, 0), white);
	part(new THREE.CylinderGeometry(0.95, 0.4, 0.17, 12).translate(0, -0.085, 0), blue);
	part(new THREE.CylinderGeometry(0.4, 0.3, 0.07, 12).translate(0, -0.2, 0), dark);
	part(new THREE.SphereGeometry(0.34, 9, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.1, 1).translate(0, 0.19, 0), "#bfe6ff");
	for (let i = 0; i < 8; i++) part(new THREE.IcosahedronGeometry(0.075, 0).translate(Math.cos(i * Math.PI / 4) * 0.93, 0, Math.sin(i * Math.PI / 4) * 0.93), i % 2 ? red : "#ffd23e", rim);
	body.add(rim);
	plane.add(body);
	scene.add(plane);

	const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.85, 14).rotateX(-Math.PI / 2),
		new THREE.MeshBasicMaterial({ color: "#000022", transparent: true, opacity: 0.22, depthWrite: false }));
	toys.add(shadow);

	/* Confetti for a new town */
	const BITS = 40;
	const confetti = instanced(new THREE.BoxGeometry(0.13, 0.13, 0.02), freeMat, BITS);
	const bits = Array.from({ length: BITS }, () => ({ p: V(), v: V() }));
	["#cc0000", "#58b9f7", "#ffd23e", "#ffffff"].forEach((hex, k) => {
		for (let i = k; i < BITS; i += 4) confetti.setColorAt(i, tint.set(hex));
	});
	let party = 0;
	let stopped = false;
	confetti.visible = false;

	/* Paint pass, for the Impressionist style */
	const frame = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
	const paintMat = new THREE.ShaderMaterial({
		vertexShader: paintVert, fragmentShader: paintFrag, depthTest: false,
		uniforms: { uFrame: { value: frame.texture }, uPixel: { value: new THREE.Vector2() } },
	});
	const canvasScene = new THREE.Scene();
	const canvasQuad = new THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>(new THREE.PlaneGeometry(2, 2), paintMat);
	canvasQuad.frustumCulled = false;
	canvasScene.add(canvasQuad);

	/* Film pass, for the realistic look, which renders brighter than a screen can show */
	const filmMat = new THREE.ShaderMaterial({
		vertexShader: paintVert, fragmentShader: filmFrag, depthTest: false,
		uniforms: { uFrame: { value: frame.texture }, uExposure: { value: 1 } },
	});
	// Resolution drops a step whenever frames run slow for a second, so phones keep up
	let quality = 1, slowFor = 0, frameMs = 16, before = 0, sinceDrop = 0, settled = false;
	let earth: Earth | null = null;
	let real = false;
	const wearTheme = async () => {
		const want = theme;
		if (want.real && !earth) {
			const made = await createEarth(renderer, towns, small);
			if (stopped) { made.dispose(); return; }
			if (earth) made.dispose();
			else {
				earth = made;
				made.group.visible = false;
				made.ufo.visible = false;
				scene.add(made.group);
				plane.add(made.ufo);
			}
			if (theme !== want) return; // the visitor moved on while it loaded
		}
		real = want.real;
		toys.visible = body.visible = !real;
		if (earth) earth.group.visible = earth.ufo.visible = real;
		scene.environment = real && earth ? earth.env : null;
		applyTheme();
		resize();
	};
	const applyTheme = () => {
		const col = ground.attributes.aColor as THREE.BufferAttribute;
		const palette = BIOMES.map((x) => new THREE.Color(theme.land[x]));
		for (let f = 0; f < faceBiome.length; f++) {
			tint.copy(palette[faceBiome[f]]).multiplyScalar(0.9 + 0.2 * noise(f * 0.77, 3, 0));
			for (let k = 0; k < 3; k++) col.setXYZ(f * 3 + k, tint.r, tint.g, tint.b);
		}
		col.needsUpdate = true;
		const seaCol = sea.attributes.aColor as THREE.BufferAttribute;
		const shallow = new THREE.Color(theme.water[0]), deep = new THREE.Color(theme.water[1]);
		for (let i = 0; i < seaDepth.length; i++) {
			tint.lerpColors(shallow, deep, seaDepth[i]);
			seaCol.setXYZ(i, tint.r, tint.g, tint.b);
		}
		seaCol.needsUpdate = true;
		for (let i = 0; i < spots.length; i++) trees.setColorAt(i, tint.set(theme.tree).multiplyScalar(0.8 + 0.4 * noise(i * 0.9, 0, 5)));
		trees.instanceColor!.needsUpdate = true;
		for (let i = 0; i < towns.length; i++) gems.setColorAt(i, tint.set(theme.gem));
		gems.instanceColor!.needsUpdate = true;
		routeMat.uniforms.uColor.value.set(theme.route);
		u.uWire.value = theme.wire;
		clouds.visible = !theme.wire;
		paintTowns();
	};
	u.uStretch.value = theme.stretch;

	const groundUnder = (p: THREE.Vector3) => real && earth ? earth.heightAt(p) : Math.max(0, heightAt(p)) * u.uStretch.value;
	const townGround = (i: number) => real && earth ? earth.townHeight[i] : ground0[i] * u.uStretch.value;

	/* Flight state */
	const pos = towns[start]?.pos.clone() ?? new THREE.Vector3(1, 0, 0);
	const heading = V().crossVectors(UP, pos).normalize(); // east
	pos.applyAxisAngle(heading, 5 / R); // start a little off the first town, so it's in view
	heading.addScaledVector(pos, -pos.dot(heading)).normalize();
	const camHeading = heading.clone();
	let speed = 0, alt = 3.4, bank = 0, zoom = 1;
	let target: { pos: THREE.Vector3; town: number | null } | null = null;
	let circling = 0; // seconds spent at a reached target
	const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	let touring = !calm;
	let idle = 0;
	let engaged = false; // the visitor has taken over, so towns count as found
	let pace = calm ? 0 : NORMAL; // with reduced motion, sit still until asked
	let level = 1, size: number = HEIGHTS[level][2];
	let planetView = false, planetMix = 0;
	const orbit = V().copy(pos), orbitGoal = V().copy(pos);
	let planetZoom = 1;
	const keys = new Set<string>();
	let stickX = 0, stickY = 0;
	let near: number | null = null;
	let lastTown = start;
	const toured = new Set<number>([start]);

	let lastState = "";
	const emit = () => {
		const s: GlobeState = {
			near, planetView, touring, pace, height: level,
			target: target && !circling ? { town: target.town, km: Math.round((pos.angleTo(target.pos) * R * KM) / 50) * 50 } : null,
		};
		const key = JSON.stringify(s);
		if (key !== lastState) { lastState = key; opts.onState(s); }
	};

	const goTo = (p: THREE.Vector3, town: number | null) => { target = { pos: p.clone().normalize(), town }; circling = 0; };
	const takeOver = () => { idle = 0; engaged = true; touring = false; };
	const setPace = (to: number) => { pace = clamp(to, 0, PACES.length - 1); emit(); };
	const setHeight = (to: number) => { level = clamp(to, 0, HEIGHTS.length - 1); emit(); };
	const wake = () => { if (!pace) setPace(NORMAL); }; // picking a destination means go

	// The tour follows trips Neil really took, and hops to somewhere new at a dead end
	const nextStop = () => {
		if (toured.size >= towns.length) toured.clear();
		const options = trips.flatMap((t) => t.from === lastTown ? [t.to] : t.to === lastTown ? [t.from] : []).filter((t) => !toured.has(t));
		let next = options.sort((x, y) => towns[y].rank - towns[x].rank)[Math.floor(Math.random() * Math.min(4, options.length))];
		if (next === undefined) {
			const rest = towns.map((_, i) => i).filter((i) => !toured.has(i));
			next = rest.sort((x, y) => pos.angleTo(towns[x].pos) - pos.angleTo(towns[y].pos))[0];
		}
		goTo(towns[next].pos, next);
	};

	const discover = (i: number) => {
		found.add(i);
		paintTowns();
		party = real ? 0 : 2.2;
		confetti.visible = !real;
		for (const bit of bits) {
			bit.p.copy(towns[i].pos).multiplyScalar(R + 1 * u.uStretch.value + 0.5);
			bit.v.randomDirection().multiplyScalar(1.6 + Math.random() * 2).addScaledVector(towns[i].pos, 4.5);
		}
		opts.onFound(i);
	};

	/* Input */
	const pointers = new Map<number, { x: number; y: number }>();
	let downAt = { x: 0, y: 0, t: 0 }, dragged = false, pinch = 0;
	const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
	const surface = new THREE.Sphere(new THREE.Vector3(), R + 0.4);
	const el = renderer.domElement;
	el.style.touchAction = "none";

	const setPlanetView = (on: boolean) => {
		if (on === planetView) return;
		planetView = on;
		planetZoom = 1;
		if (on) { orbit.copy(pos); orbitGoal.copy(pos); }
		else zoom = 1;
		emit();
	};
	const zoomBy = (f: number) => {
		if (planetView) {
			planetZoom = Math.min(1.25, planetZoom * f);
			if (planetZoom < 0.52) setPlanetView(false);
		} else {
			zoom = Math.max(0.6, zoom * f);
			if (zoom > 2.6) setPlanetView(true);
		}
	};
	const onDown = (e: PointerEvent) => {
		el.setPointerCapture(e.pointerId);
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pointers.size === 1) { downAt = { x: e.clientX, y: e.clientY, t: performance.now() }; dragged = false; }
		else { dragged = true; stickX = stickY = pinch = 0; }
	};
	const onMove = (e: PointerEvent) => {
		const p = pointers.get(e.pointerId);
		if (!p) return;
		const dx = e.clientX - p.x, dy = e.clientY - p.y;
		p.x = e.clientX; p.y = e.clientY;
		if (pointers.size === 2) {
			const [p1, p2] = [...pointers.values()];
			const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);
			if (pinch) zoomBy(pinch / d);
			pinch = d;
			return;
		}
		if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 9) dragged = true;
		if (!dragged) return;
		if (planetView) {
			const k = 0.0042 * planetZoom;
			orbitGoal.applyAxisAngle(UP, -dx * k);
			const lat = Math.asin(clamp(orbitGoal.y, -1, 1));
			const flat = Math.hypot(orbitGoal.x, orbitGoal.z), nl = clamp(lat + dy * k, -1.35, 1.35);
			orbitGoal.set((orbitGoal.x / flat) * Math.cos(nl), Math.sin(nl), (orbitGoal.z / flat) * Math.cos(nl));
		} else {
			if (pointers.size > 1) return;
			takeOver();
			target = null; circling = 0;
			stickX = clamp((downAt.x - e.clientX) / 110, -1, 1);
			stickY = clamp((downAt.y - e.clientY) / 130, -1, 1);
		}
	};
	const onUp = (e: PointerEvent) => {
		if (!pointers.delete(e.pointerId)) return;
		pinch = 0;
		if (pointers.size) return;
		stickX = stickY = 0;
		if (dragged || e.type === "pointercancel" || performance.now() - downAt.t > 500) return;
		const box = el.getBoundingClientRect();
		ndc.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
		ray.setFromCamera(ndc, camera);
		if (!ray.ray.intersectSphere(surface, v)) return;
		v.normalize();
		let best = -1, bestAngle = (planetView ? 5 : 2.5) / R;
		towns.forEach((t, i) => { const ang = t.pos.angleTo(v); if (ang < bestAngle) [best, bestAngle] = [i, ang]; });
		takeOver();
		wake();
		goTo(best >= 0 ? towns[best].pos : v, best >= 0 ? best : null);
		setPlanetView(false);
	};
	const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomBy(Math.exp(clamp(e.deltaY, -60, 60) * 0.004)); };
	const STEER = ["arrowleft", "arrowright", "arrowup", "arrowdown", "a", "d", "w", "s", " "];
	const onKey = (e: KeyboardEvent) => {
		const k = e.key.toLowerCase();
		if (e.type === "keyup") { keys.delete(k); return; }
		if (e.metaKey || e.ctrlKey || e.altKey || !STEER.includes(k)) return;
		// Leave the keys alone while a panel or button has focus
		if (e.target instanceof Element && e.target.closest("button, input, [role=dialog]")) return;
		e.preventDefault();
		// Speed keys work a notch at a time and leave the course alone
		const notch = k === "arrowup" || k === "w" ? 1 : k === "arrowdown" || k === "s" ? -1 : 0;
		if (notch || k === " ") {
			idle = 0;
			if (!e.repeat) setPace(notch ? pace + notch : pace ? 0 : NORMAL);
			return;
		}
		keys.add(k);
		takeOver();
		target = null; circling = 0;
		setPlanetView(false);
	};
	const onBlur = () => keys.clear();
	el.addEventListener("pointerdown", onDown);
	el.addEventListener("pointermove", onMove);
	el.addEventListener("pointerup", onUp);
	el.addEventListener("pointercancel", onUp);
	el.addEventListener("wheel", onWheel, { passive: false });
	window.addEventListener("keydown", onKey);
	window.addEventListener("keyup", onKey);
	window.addEventListener("blur", onBlur);

	/* Labels: only the few best towns in view, and never two on top of each other */
	const labelEls = new Map<number, HTMLButtonElement>();
	const labelFor = (i: number) => {
		let l = labelEls.get(i);
		if (!l) {
			l = document.createElement("button");
			l.type = "button";
			l.tabIndex = -1; // the passport lists every town for keyboards
			l.className = "globe-label";
			l.innerHTML = "<span class='globe-label-pin'></span><span class='globe-label-name'></span>";
			l.querySelector(".globe-label-name")!.textContent = towns[i].name;
			l.addEventListener("click", () => { takeOver(); wake(); goTo(towns[i].pos, i); setPlanetView(false); l!.blur(); });
			if (towns[i].current) {
				l.classList.add("is-home");
				l.querySelector(".globe-label-name")!.insertAdjacentHTML("afterend", "<span class='globe-label-note'>Neil lives here</span>");
			}
			labels.appendChild(l);
			labelEls.set(i, l);
		}
		const known = found.has(i);
		if (towns[i].current) {
			// A house, found or not
			if (!l.dataset.face) {
				l.dataset.face = "home";
				l.querySelector(".globe-label-pin")!.innerHTML = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M12 3 2.5 11h2.7v9.5h5v-6h3.6v6h5V11h2.7z' fill='currentColor'/></svg>";
			}
			return l;
		}
		const badge = known ? opts.badgeFor(towns[i]) : undefined;
		const face = badge ?? (known ? "✓" : "?");
		if (l.dataset.face !== face) {
			l.dataset.face = face;
			l.classList.toggle("is-found", known);
			const pin = l.querySelector(".globe-label-pin")!;
			pin.textContent = badge ? "" : face;
			if (badge) {
				const img = document.createElement("img");
				img.alt = "";
				const plain = towns[i].badge!;
				img.onerror = () => { if (img.src !== plain) img.src = plain; };
				img.src = badge;
				pin.appendChild(img);
			}
		}
		return l;
	};
	let shown = new Set<number>();
	let width = 1, height = 1;
	const updateLabels = () => {
		const camDist = camera.position.length();
		const edge = Math.acos(Math.min(1, R / camDist));
		const picks: { i: number; x: number; y: number; score: number }[] = [];
		towns.forEach((t, i) => {
			const lift = real ? townGround(i) + 0.12 + 0.18 * size + (t.current ? 0.25 : 0) : townGround(i) + 1.5 * u.uStretch.value + 0.4;
			if (camera.position.angleTo(t.pos) > edge + Math.acos(R / (R + lift)) * 0.6) return;
			const away = pos.angleTo(t.pos) * R;
			if (!planetView && ((away > 34 && !t.current) || (i === near && !t.current))) return; // the card already names the town below
			v.copy(t.pos).multiplyScalar(R + lift).project(camera);
			if (v.z > 1 || Math.abs(v.x) > 0.96 || Math.abs(v.y) > 0.94) return;
			const score = (planetView ? -t.places.length * 0.12 : away) - t.rank * 4 - (t.current ? 200 : 0) - (shown.has(i) ? 5 : 0) - (!planetView && target?.town === i ? 60 : 0);
			picks.push({ i, x: (v.x * 0.5 + 0.5) * width, y: (0.5 - v.y * 0.5) * height, score });
		});
		picks.sort((p1, p2) => p1.score - p2.score);
		const kept: typeof picks = [];
		const max = small ? 6 : planetView ? 14 : 9;
		for (const p of picks) {
			if (kept.length >= max) break;
			if (kept.every((o) => Math.abs(o.x - p.x) > (small ? 92 : 120) || Math.abs(o.y - p.y) > 62)) kept.push(p);
		}
		const next = new Set(kept.map((k) => k.i));
		for (const i of shown) if (!next.has(i)) labelEls.get(i)!.classList.remove("is-shown");
		for (const k of kept) {
			const l = labelFor(k.i);
			l.style.transform = `translate(${k.x.toFixed(1)}px, ${k.y.toFixed(1)}px) translate(-50%, -100%)`;
			l.classList.add("is-shown");
		}
		shown = next;
	};

	const resize = () => {
		width = root.clientWidth || 1; height = root.clientHeight || 1;
		// The paint pass blurs detail away, so extra pixels would be wasted on it
		// and the realistic look does far more work per pixel
		const ratio = theme.paint ? 1 : Math.min(window.devicePixelRatio, real ? (small ? 1.25 : 1.5) : small ? 1.75 : 2) * (real ? quality : 1);
		renderer.setPixelRatio(ratio);
		renderer.setSize(width, height);
		frame.setSize(Math.round(width * ratio), Math.round(height * ratio));
		paintMat.uniforms.uPixel.value.set(1 / width, 1 / height);
		camera.aspect = width / height;
		camera.fov = camera.aspect < 1 ? 64 : 50;
		camera.updateProjectionMatrix();
	};
	const watcher = new ResizeObserver(resize);
	watcher.observe(root);
	resize();

	/* Frame */
	const right = V(), camUp = V(), chase = V(), look = V(), far = V(), basis = new THREE.Matrix4();
	const dayC = new THREE.Color(), nightC = new THREE.Color();
	const shade = (out: THREE.Color, [d, n]: [string, string]) => out.lerpColors(dayC.set(d), nightC.set(n), night.value);

	const step = (dt: number) => {
		/* Steering */
		const left = keys.has("arrowleft") || keys.has("a"), rightKey = keys.has("arrowright") || keys.has("d");
		let turn = (left ? 1 : 0) - (rightKey ? 1 : 0) || stickX;
		// The realistic camera sits much closer, so the same speed would feel far quicker
		const [, room, snug] = HEIGHTS[level];
		size = damp(size, snug, 1.8, dt);
		const pull = 0.35 + 0.65 * size; // things rush by faster down low, so ease off
		const cruise = (real ? 1.7 : 3.6) * pull, rate = PACES[pace][1];
		let goal = cruise * rate * (1 + stickY * 0.6), cruiseAlt = 0;

		idle = !pace || keys.size || pointers.size || planetView || (target && !circling) ? 0 : idle + dt;
		if (idle > IDLE && !touring && !calm) { touring = true; engaged = false; target = null; circling = 0; }
		if (touring && !target) nextStop();
		if (target) {
			const away = pos.angleTo(target.pos) * R;
			if (!circling && away < 2.2) {
				circling = 0.001;
				if (target.town !== null) { lastTown = target.town; toured.add(target.town); }
			}
			if (circling) {
				circling += dt;
				// A steady ring around the town, whatever the speed
				goal = (real ? 0.8 : 1.7) * rate;
				turn = goal / 2.2 / TURN;
				if (touring && circling > LINGER) { target = null; circling = 0; }
			} else {
				const off = turnToward(pos, heading, target.pos);
				turn = clamp(off * 2.2, -1, 1);
				// Long hauls go fast and high; ease in at the end
				goal = (Math.abs(off) > 0.9 ? cruise * 0.6 : clamp(away * 0.5, cruise * 0.6, (real ? 5 : 9) * pull * Math.max(1, rate))) * Math.min(1, rate);
				cruiseAlt = clamp((away - 10) * 0.12, 0, 6) * (level === 2 ? 1 : level ? 0.25 : 0);
			}
		}
		speed = damp(speed, goal, 2.2, dt);
		bank = damp(bank, turn, 5, dt);
		heading.applyAxisAngle(pos, bank * TURN * dt);
		right.crossVectors(heading, pos).normalize();
		// Moving forward turns the globe about the axis off the left wing
		const stepAngle = (speed * dt) / R;
		pos.applyAxisAngle(right, -stepAngle).normalize();
		heading.applyAxisAngle(right, -stepAngle).addScaledVector(pos, -pos.dot(heading)).normalize();
		const groundH = groundUnder(pos);
		// Climb early for what's ahead, and faster than it sinks
		let clear = groundH;
		for (const d of [0.4, 0.9, 1.6]) clear = Math.max(clear, groundUnder(v.copy(pos).addScaledVector(heading, d / R).normalize()));
		const goalAlt = (real ? clear + room : clear + 1 + room) + cruiseAlt;
		alt = Math.max(groundH + 0.2, damp(alt, goalAlt, goalAlt > alt ? 4 : 1.8, dt));

		/* Towns */
		let closest: number | null = null, closestAway = NEAR;
		towns.forEach((t, i) => {
			const d = pos.angleTo(t.pos) * R - (i === near ? 0.9 : 0) - (circling && target?.town === i ? 2 : 0);
			if (d < closestAway) [closest, closestAway] = [i, d];
		});
		near = closest;
		if (near !== null && engaged && !found.has(near)) discover(near);
		return groundH;
	};

	const placePlane = (groundH: number, dt: number) => {
		right.crossVectors(heading, pos).normalize();
		basis.makeBasis(right, pos, v.copy(heading).negate());
		plane.quaternion.setFromRotationMatrix(basis);
		plane.position.copy(pos).multiplyScalar(R + alt + Math.sin(u.uTime.value * 1.7) * 0.05 * size);
		// Leans into turns, and nose down as it picks up speed
		body.rotation.set(-clamp(speed * (real ? 0.07 : 0.035), 0, 0.3), 0, bank * 0.5);
		rim.rotation.y += dt * 1.5;
		// Bigger from space, so it can still be found
		plane.scale.setScalar((real ? 0.9 : 1) * size * (1 + planetMix * 5 / size));
		if (real && earth) earth.ufo.rotation.copy(body.rotation);
		shadow.quaternion.copy(plane.quaternion);
		shadow.position.copy(pos).multiplyScalar(R + groundH + 0.12);
		shadow.visible = planetMix < 0.3;

		scene.environmentIntensity = 0.95 - night.value * 0.8;
		scene.environmentRotation.setFromQuaternion(q.setFromUnitVectors(UP, pos)); // reflections need to know which way is up
	};

	const placeCamera = (dt: number) => {
		camHeading.lerp(heading, 1 - Math.exp(-2.6 * dt));
		camHeading.addScaledVector(pos, -pos.dot(camHeading)).normalize();
		planetMix = damp(planetMix, planetView ? 1 : 0, 3.2, dt);
		const k = planetMix * planetMix * (3 - 2 * planetMix);
		chase.copy(plane.position).addScaledVector(camHeading, (real ? -3.7 : -9.5) * zoom * size).addScaledVector(pos, (real ? 1.25 : 5.2) * zoom * size);
		// Keep the camera out of hillsides
		const floor = R + groundUnder(v.copy(chase).normalize()) + (real ? 0.2 : 1);
		if (chase.length() < floor) chase.setLength(floor);
		look.copy(plane.position).addScaledVector(camHeading, 6 * size).addScaledVector(pos, (real ? -1.75 : -1.6) * size);
		orbit.lerp(orbitGoal, 1 - Math.exp(-9 * dt)).normalize();
		far.copy(orbit).multiplyScalar(R * (camera.aspect < 1 ? 3.9 : 3.05) * Math.max(0.6, planetZoom));
		// Swing out along the sphere, never through it
		const reach = THREE.MathUtils.lerp(chase.length(), far.length(), k);
		camera.position.copy(chase).normalize().lerp(v.copy(far).normalize(), k).normalize().multiplyScalar(reach);
		camUp.copy(pos).lerp(v.copy(UP).addScaledVector(orbit, -orbit.y).normalize(), k).normalize();
		camera.up.copy(camUp);
		camera.lookAt(look.multiplyScalar(1 - k));
		u.uSpace.value = k;
		camera.near = THREE.MathUtils.lerp(real ? 0.04 : 0.2, 20, k);
		camera.updateProjectionMatrix();

		// The sun sits over the viewer's shoulder, so the side in view is always lit
		camera.getWorldDirection(v);
		right.crossVectors(v, camera.up).normalize();
		u.uSunDir.value.copy(camera.position).normalize().multiplyScalar(1.1).addScaledVector(right, 0.75).addScaledVector(camUp, 0.35 * k).addScaledVector(v, -0.25).normalize();
	};

	let raf = 0, last = performance.now();
	const tick = (now: number) => {
		if (stopped) return;
		raf = requestAnimationFrame(tick);
		const dt = clamp((now - last) / 1000, 0, 0.05);
		// A gap over a tenth of a second is a paused tab, not a slow frame
		if (real && now - last < 100) {
			frameMs += (now - last - frameMs) * 0.05;
			slowFor = now - last > 22 ? slowFor + dt : Math.max(0, slowFor - dt * 0.5);
			sinceDrop += dt;
			if (before && sinceDrop > 2) {
				// A screen held to 30 frames a second gains nothing from fewer pixels, so give them back
				if (frameMs > before * 0.93) { quality /= 0.8; settled = true; resize(); }
				before = 0;
			} else if (!before && !settled && slowFor > 1.5 && quality > 0.55) {
				before = frameMs; sinceDrop = 0; slowFor = 0;
				quality *= 0.8;
				resize();
			}
		}
		last = now;
		u.uTime.value += dt;
		night.value = damp(night.value, night.goal, 3, dt);
		u.uNight.value = night.value;
		u.uStretch.value = damp(u.uStretch.value, theme.stretch, 3, dt);
		u.uWobble.value = damp(u.uWobble.value, theme.wobble, 3, dt);
		shade(u.uHaze.value, theme.haze);
		shade(u.uZenith.value, theme.zenith);
		shade(u.uAmbient.value, theme.ambient);
		shade(u.uSun.value, theme.sun);

		placePlane(step(dt), dt);
		placeCamera(dt);
		if (real && earth) {
			camera.updateMatrixWorld();
			earth.update({ camera, time: u.uTime.value, space: u.uSpace.value, night: night.value, pos, orbit, plane: plane.position, planeScale: plane.scale.x, found });
		}
		starMat.size = real ? 1.2 : 2;
		starMat.opacity = Math.max(u.uSpace.value * (real ? 0.6 : 1), night.value, theme.wire) * 0.9;
		// Up close, only the trips to and from the town below; from space, all of them
		routeMat.uniforms.uOpacity.value = u.uSpace.value * (real ? 0.13 : 0.4);
		routeMat.uniforms.uFocus.value = planetView || real ? -9 : near ?? -9;
		beamMat.opacity = 0.35 + Math.sin(u.uTime.value * 3) * 0.15;

		if (!real) towns.forEach((t, i) => {
			const s = found.has(i) ? 0 : 1 + planetMix * 1.6;
			gems.setMatrixAt(i, place(t.pos, (ground0[i] + 1.1) * u.uStretch.value + 0.25 + Math.sin(u.uTime.value * 2 + i) * 0.1, u.uTime.value * 1.6 + i, s, s, s));
		});
		gems.instanceMatrix.needsUpdate = true;

		if (party > 0) {
			party -= dt;
			bits.forEach((bit, i) => {
				bit.v.addScaledVector(bit.p, (-6 * dt) / bit.p.length());
				bit.p.addScaledVector(bit.v, dt);
				q.setFromAxisAngle(w.set(1, i % 3, 1).normalize(), u.uTime.value * 7 + i);
				confetti.setMatrixAt(i, m.compose(bit.p, q, scale.setScalar(Math.min(1, party))));
			});
			confetti.instanceMatrix.needsUpdate = true;
			confetti.visible = party > 0;
		}

		camera.updateMatrixWorld();
		updateLabels();
		emit();

		if (theme.paint || real) {
			canvasQuad.material = real ? filmMat : paintMat;
			filmMat.uniforms.uExposure.value = 0.95 + night.value * 0.9;
			renderer.setRenderTarget(frame);
			renderer.render(scene, camera);
			renderer.setRenderTarget(null);
			renderer.render(canvasScene, camera);
		} else {
			renderer.render(scene, camera);
		}
	};
	await wearTheme();
	last = performance.now();
	raf = requestAnimationFrame(tick);

	return {
		setArt(art: string) {
			if (theme === themeFor(art)) return;
			theme = themeFor(art);
			void wearTheme();
		},
		setDark(on: boolean) { night.goal = on ? 1 : 0; },
		setPlanetView,
		setPace,
		setHeight,
		flyTo(i: number) { takeOver(); wake(); goTo(towns[i].pos, i); setPlanetView(false); },
		setTour(on: boolean) {
			touring = on;
			if (on) { wake(); target = null; circling = 0; engaged = false; setPlanetView(false); }
			else { target = null; circling = 0; engaged = true; }
		},
		dispose() {
			stopped = true;
			cancelAnimationFrame(raf);
			watcher.disconnect();
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("keyup", onKey);
			window.removeEventListener("blur", onBlur);
			scene.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.LineSegments) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
			canvasQuad.geometry.dispose();
			paintMat.dispose();
			filmMat.dispose();
			earth?.dispose();
			frame.dispose();
			renderer.dispose();
			el.remove();
			labels.replaceChildren();
		},
	};
}

export type GlobeEngine = Awaited<ReturnType<typeof createGlobe>>;
