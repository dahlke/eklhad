import * as THREE from "three";
import { R, KM, toLatLng, toVec, type Town, type Trip } from "./planet";
import { beamFor } from "./beams";
import { hasModel, landmarkSize, landmarkTurn, modelSpot } from "./models";
import { createPalette, themeFor } from "./themes";
import { createEarth } from "./earth";
import { createCity } from "./city";
import { blendFrag, blendVert, routeFrag, routeVert } from "./earthShaders";

export interface GlobeState {
	near: number | null; // town in view
	target: { town: number | null; km: number } | null;
	planetView: boolean;
	touring: boolean;
	inCity: boolean; // real streets and buildings are showing
	bearing: number; // degrees clockwise from north, in steps of 5
}

interface Options {
	towns: Town[];
	trips: Trip[];
	found: Set<number>;
	art: string;
	dark: boolean;
	onState: (s: GlobeState) => void;
	onFound: (town: number) => void;
	onEgg: (town: number) => void; // someone clicked the town's beam up close
	playButton: HTMLElement; // plays the city's surprise, and floats over its beam or landmark
	badgeFor: (url: string) => string; // the copy for the style in use
}

// How far the camera sits from the ground, in units of 64 km
const CLOSEST = 0.0032, FARTHEST = 330;
const PLANET = 60; // beyond this it is the planet view
const TOWN_VIEW = 0.05; // where a visit to a town ends up
const MAX_TILT = 1.4;
// Places best seen from somewhere in particular, for a mountain, trees, or a landmark with its city behind it:
// lat, lng, meters away, tilt, bearing
const VIEWS: Record<string, [number, number, number, number, number]> = {
	"Mount Shasta": [41.39, -122.215, 11000, 1.27, 35],
	"Avenue of the Giants": [40.2545, -123.8225, 650, 1.2, 330],
	"Zermatt": [45.995, 7.705, 7000, 1.27, 222],
	"Yosemite Valley": [37.735, -119.59, 5200, 1.28, 78],
	"San Francisco": [37.8199, -122.4786, 4200, 1.22, 118],
	"Sacramento": [38.5806, -121.5083, 1100, 1.15, 48],
	"New York": [40.6893, -74.0445, 1500, 1.22, 42],
	"Los Angeles": [34.1341, -118.3217, 1900, 1.15, 5],
	"Grand Canyon National Park": [36.1, -112.1, 9000, 1.15, 60],
};
// Where to stand to see a town, and which way to look
export const standpoint = (t: Town) => {
	const best = VIEWS[t.name], at = beamFor(t)?.at ?? modelSpot(t) ?? toLatLng(t.pos);
	if (best && !beamFor(t)) return { name: t.name, lat: best[0], lng: best[1], heading: best[4], wild: true };
	const [lat, lng] = Array.isArray(at) ? at : [at.lat, at.lng];
	return { name: t.name, lat, lng, heading: 20, wild: false };
};
const NEAR = 1.9; // units from a town that count as being there
const REST = 20000; // milliseconds without input before drawing stops
const OPENING = 16; // seconds to come down from space when the page opens
const DRIFT = 60000; // milliseconds untouched before the view eases back out to the whole planet
const LINGER = 16; // seconds the tour looks around a town
const V = () => new THREE.Vector3();
const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;

export async function createGlobe(root: HTMLElement, labels: HTMLElement, opts: Options) {
	const { towns, trips, found } = opts;
	const small = Math.min(window.innerWidth, window.innerHeight) < 600;
	const OUT = small && root.clientWidth < root.clientHeight ? 290 : 205; // far enough to fit the whole planet

	const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
	root.appendChild(renderer.domElement);
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera(50, 1, 0.2, 2000);

	let theme = themeFor(opts.art);
	const night = { value: opts.dark ? 1 : 0, goal: opts.dark ? 1 : 0 };

	const palette = createPalette(theme, night.value);
	const uTime = { value: 0 }, uSpace = { value: 0 };
	const v = V(), w = V(), UP = new THREE.Vector3(0, 1, 0);
	const start = Math.max(towns.findIndex((t) => t.current), 0);

	const earth = await createEarth(renderer, towns, small, palette);
	const city = createCity(small, towns, earth.woodsAt, palette);
	city.scene.environment = earth.env;
	scene.add(earth.group);
	let cityMix = 0, stopped = false;

	/* Routes */
	const routePos: number[] = [], routeAlong: number[] = [];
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
				const h = lift ? 0.5 + Math.sin((Math.PI * k) / steps) * lift : earth.heightAt(v) + 0.12;
				v.multiplyScalar(R + h);
				routePos.push(v.x, v.y, v.z);
				routeAlong.push((angle * R * k) / steps);
			}
		}
	}
	const routeGeo = new THREE.BufferGeometry();
	routeGeo.setAttribute("position", new THREE.Float32BufferAttribute(routePos, 3));
	routeGeo.setAttribute("aAlong", new THREE.Float32BufferAttribute(routeAlong, 1));
	const routeMat = new THREE.ShaderMaterial({
		vertexShader: routeVert, fragmentShader: routeFrag, transparent: true, depthWrite: false,
		uniforms: { uTime, uSpace, uFound: palette.uniforms.uFound },
	});
	scene.add(new THREE.LineSegments(routeGeo, routeMat));

	/* Stars, at night */
	const starPos: number[] = [];
	for (let i = 0; i < 1400; i++) {
		const y = 1 - (2 * (i + 0.5)) / 1400, r = Math.sqrt(1 - y * y), t = (Math.sin(i * 127.1) * 43758.5) % (2 * Math.PI);
		starPos.push(r * Math.cos(t) * 1000, y * 1000, r * Math.sin(t) * 1000);
	}
	const starMat = new THREE.PointsMaterial({ color: "#ffffff", size: 1.2, sizeAttenuation: false, transparent: true, depthWrite: false });
	const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(starPos, 3)), starMat);
	stars.renderOrder = -1;
	scene.add(stars);

	/* The city is drawn apart from the globe, then laid over it */
	const frame = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
	const cityFrame = frame.clone();
	const blendMat = new THREE.ShaderMaterial({
		vertexShader: blendVert, fragmentShader: blendFrag, depthTest: false,
		uniforms: { uFrame: { value: frame.texture }, uCity: { value: cityFrame.texture }, uCityMix: { value: 0 } },
	});
	const canvasScene = new THREE.Scene();
	const canvasQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blendMat);
	canvasQuad.frustumCulled = false;
	canvasScene.add(canvasQuad);
	// Resolution drops a step whenever frames run slow for a second, so phones keep up
	let quality = 1, slowFor = 0, frameMs = 16, before = 0, sinceDrop = 0, settled = false;

	/* The camera looks at a spot on the ground. What the visitor asks for goes in `goal`, and
	   the view eases toward it. */
	const pos = towns.find((t) => t.current)?.pos.clone() ?? toVec(37.77, -122.42);
	const view = { dist: OUT, tilt: 0, bearing: 0 };
	const goal = { pos: pos.clone(), dist: view.dist, tilt: 1.05, bearing: 0 };
	const heading = V(), north = V(), east = V();
	const bearings = (at: THREE.Vector3) => {
		east.crossVectors(UP, at).normalize();
		north.crossVectors(at, east);
		heading.copy(north).multiplyScalar(Math.cos(view.bearing)).addScaledVector(east, Math.sin(view.bearing));
	};
	interface Flight { from: THREE.Vector3; to: THREE.Vector3; town: number | null; t: number; secs: number; d0: number; d1: number; rise: number; b0: number; b1: number }
	let flight: Flight | null = null;
	const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	let touring = false, lingered = 0;
	let engaged = false; // the visitor has taken over, so towns count as found
	const keys = new Set<string>();
	let near: number | null = null;
	let lastTown = start;
	const toured = new Set<number>([start]);
	const isPlanet = () => goal.dist > PLANET && !flight;

	// With nothing going on the picture stands still, so an open page costs next to nothing
	let awake = performance.now() + REST, scrolled = 0;
	const wake = () => { awake = performance.now() + REST; };
	let untouched = 0, ticked = performance.now();
	const touch = () => { untouched = 0; };

	let lastState = "";
	const emit = () => {
		const s: GlobeState = {
			near, planetView: isPlanet(), touring, inCity: cityMix > 0.5, bearing: Math.round(((view.bearing * 57.29578) % 360) / 5) * 5,
			target: flight && flight.town !== null && pos.angleTo(flight.to) * R > 1 ? { town: flight.town, km: Math.round((pos.angleTo(flight.to) * R * KM) / 10) * 10 } : null,
		};
		const key = JSON.stringify(s);
		if (key !== lastState) { lastState = key; opts.onState(s); }
	};

	const goTo = (p: THREE.Vector3, town: number | null, dist: number, bearing = 0.35, slow = 0) => {
		const to = p.clone().normalize(), away = pos.angleTo(to) * R, d1 = clamp(dist, CLOSEST, FARTHEST);
		// Rise high enough to see both ends on the way
		const peak = Math.log(clamp(away * 1.1, 0.001, 170)), mid = (Math.log(view.dist) + Math.log(d1)) / 2;
		const climb = Math.max(0, peak - mid);
		const secs = calm ? 0.01 : slow || clamp(1.6 + Math.abs(Math.log(view.dist / d1)) * 0.4 + climb * 0.75, 1.6, 7.5);
		const b0 = view.bearing, turn = ((bearing - b0 + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
		flight = { from: pos.clone(), to, town, t: 0, secs, d0: Math.log(view.dist), d1: Math.log(d1), rise: climb, b0, b1: b0 + turn };
		lingered = 0;
		wake();
	};
	const visit = (i: number, slow = 0) => {
		const best = VIEWS[towns[i].name], spot = modelSpot(towns[i]) ?? beamFor(towns[i])?.at;
		goal.tilt = best?.[3] ?? 1.05;
		if (best) goTo(toVec(best[0], best[1]), i, best[2] / (KM * 1000), best[4] / 57.29578, slow);
		else goTo(spot ? toVec(...spot) : towns[i].pos, i, TOWN_VIEW, 0.35 + landmarkTurn(towns[i]) / 57.29578, slow);
	};
	const settle = () => { // stop where we are
		flight = null;
		goal.pos.copy(pos); goal.dist = view.dist; goal.bearing = view.bearing;
	};
	const takeOver = () => { wake(); touch(); engaged = true; touring = false; if (flight) settle(); };

	// The tour follows trips Neil really took, and hops to somewhere new at a dead end
	const nextStop = () => {
		if (toured.size >= towns.length) toured.clear();
		const options = trips.flatMap((t) => t.from === lastTown ? [t.to] : t.to === lastTown ? [t.from] : []).filter((t) => !toured.has(t));
		let next = options.sort((x, y) => towns[y].rank - towns[x].rank)[Math.floor(Math.random() * Math.min(4, options.length))];
		if (next === undefined) {
			const rest = towns.map((_, i) => i).filter((i) => !toured.has(i));
			next = rest.sort((x, y) => pos.angleTo(towns[x].pos) - pos.angleTo(towns[y].pos))[0];
		}
		lastTown = next;
		toured.add(next);
		visit(next);
	};

	const discover = (i: number) => {
		found.add(i);
		opts.onFound(i);
	};

	/* Input */
	const pointers = new Map<number, { x: number; y: number }>();
	let downAt = { x: 0, y: 0, t: 0 }, dragged = false, turning = false, clickedAt = 0;
	interface Grip { d: number; angle: number; x: number; y: number }
	let grip: Grip | null = null, gripped: Grip | null = null; // two fingers: a moment ago, and when they landed
	let act: "zoom" | "tilt" | null = null, twisting = false;
	// A flick keeps the map gliding for a moment, in pixels a second
	const glide = { x: 0, y: 0, at: 0 };
	const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
	const surface = new THREE.Sphere(new THREE.Vector3(), R + 0.4);
	const el = renderer.domElement;
	el.style.touchAction = "none";

	const tiltAt = (dist: number, tilt: number) => Math.min(tilt, MAX_TILT * (1 - THREE.MathUtils.smoothstep(Math.log(dist), Math.log(6), Math.log(120))));
	const zoomBy = (f: number) => { takeOver(); goal.dist = clamp(goal.dist * f, CLOSEST, FARTHEST); };
	const rotateBy = (turn: number, lean: number) => { takeOver(); goal.bearing += turn; goal.tilt = clamp(goal.tilt + lean, 0, MAX_TILT); };
	// Slide the ground by some screen pixels
	const pan = (dx: number, dy: number) => {
		takeOver();
		const k = (2 * Math.tan(camera.fov * 0.00872665) * view.dist) / height / R;
		bearings(goal.pos);
		const across = V().crossVectors(heading, goal.pos);
		goal.pos.addScaledVector(across, -dx * k).addScaledVector(heading, (dy * k) / Math.max(0.3, Math.cos(view.tilt))).normalize();
		// Stop short of the poles, where north stops meaning anything
		const lat = Math.asin(clamp(goal.pos.y, -1, 1));
		if (Math.abs(lat) > 1.45) { const f = Math.cos(1.45) / Math.hypot(goal.pos.x, goal.pos.z); goal.pos.set(goal.pos.x * f, Math.sin(1.45) * Math.sign(lat), goal.pos.z * f); }
	};
	const setPlanetView = (on: boolean) => {
		if (on) goTo(pos, null, OUT, 0);
		else goTo(pos, null, 0.6);
		engaged = true; touring = false;
	};
	const onDown = (e: PointerEvent) => {
		el.setPointerCapture(e.pointerId);
		pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		grip = gripped = null;
		glide.x = glide.y = 0;
		if (pointers.size === 1) {
			downAt = { x: e.clientX, y: e.clientY, t: performance.now() };
			dragged = false;
			turning = e.button === 2 || e.ctrlKey || e.shiftKey;
		} else dragged = true;
	};
	const onMove = (e: PointerEvent) => {
		const p = pointers.get(e.pointerId);
		if (!p) return;
		const dx = e.clientX - p.x, dy = e.clientY - p.y;
		p.x = e.clientX; p.y = e.clientY;
		if (pointers.size === 2) {
			// Pinch or slide to zoom and move, or drag both fingers up or down to tilt. The first clear
			// movement decides which, so one never turns into the other, and a turn takes a real twist.
			const [p1, p2] = [...pointers.values()];
			const now = { d: Math.hypot(p1.x - p2.x, p1.y - p2.y), angle: Math.atan2(p2.y - p1.y, p2.x - p1.x), x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
			const turned = (from: Grip) => { const t = now.angle - from.angle; return Math.abs(t) > Math.PI ? t - Math.sign(t) * 2 * Math.PI : t; };
			if (!grip || !gripped) { grip = gripped = now; act = null; twisting = false; return; }
			if (!act) {
				const spread = Math.abs(now.d - gripped.d), up = Math.abs(now.y - gripped.y);
				if (Math.max(spread, up, Math.abs(now.x - gripped.x)) < 12 && Math.abs(turned(gripped)) < 0.2) return;
				act = up > spread * 1.5 && up > Math.abs(now.x - gripped.x) && view.dist < 6 ? "tilt" : "zoom";
				grip = now;
				return;
			}
			if (act === "tilt") rotateBy(0, -(now.y - grip.y) * 0.005);
			else {
				zoomBy(grip.d / Math.max(1, now.d));
				pan(now.x - grip.x, now.y - grip.y);
				if (twisting) rotateBy(-turned(grip), 0); else twisting = Math.abs(turned(gripped)) > 0.25;
			}
			grip = now;
			return;
		}
		if (!dragged && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) <= 6) return;
		if (pointers.size > 1) return;
		dragged = true;
		if (turning) { rotateBy(dx * 0.006, -dy * 0.005); return; }
		pan(dx, dy);
		if (e.pointerType !== "touch") return;
		const now = performance.now(), dt = clamp(now - glide.at, 4, 100);
		glide.x += ((dx * 1000) / dt - glide.x) * 0.4; glide.y += ((dy * 1000) / dt - glide.y) * 0.4; glide.at = now;
	};
	// How far up a landmark on the globe is, from 0 at its foot to 1 at its top. Leaves the answer in v.
	const landmarkTop = (i: number, top: number) => v.copy(earth.spots[i]).multiplyScalar(R + earth.townHeight[i] + 0.05).addScaledVector(earth.modelUp[i], top * earth.modelTall[i]);
	const onUp = (e: PointerEvent) => {
		if (!pointers.delete(e.pointerId)) return;
		if (grip || performance.now() - glide.at > 60) glide.x = glide.y = 0; // held still before letting go
		grip = gripped = null;
		if (pointers.size || dragged || turning || e.type === "pointercancel" || performance.now() - downAt.t > 500) return;
		const box = el.getBoundingClientRect();
		// How many pixels the tap was from something standing up, given how to find its foot and top
		const missedBy = (spot: (top: number) => THREE.Vector3, reach = 1) => {
			const [x0, y0, x1, y1] = [0, 1].flatMap((top) => { v.copy(spot(top)); return [(v.x * 0.5 + 0.5) * box.width, (0.5 - v.y * 0.5) * box.height]; });
			const px = e.clientX - box.left, py = e.clientY - box.top, along = clamp(((px - x0) * (x1 - x0) + (py - y0) * (y1 - y0)) / Math.max(1, (x1 - x0) ** 2 + (y1 - y0) ** 2), 0, reach);
			return v.z < 1 ? Math.hypot(px - x0 - along * (x1 - x0), py - y0 - along * (y1 - y0)) : Infinity;
		};
		if (cityMix > 0.5 && near !== null) {
			// A tap on the city's landmark or its beam plays the surprise again
			const beam = beamFor(towns[near]), foot = beam?.at ? toVec(...beam.at) : towns[near].pos, stand = modelSpot(towns[near]), tall = landmarkSize(towns[near], view.dist * KM * 1000);
			if ((beam && missedBy((top) => city.project(foot, top * 600, w), 1e6) < 30)
				|| (stand && missedBy((top) => city.project(toVec(...stand), top * tall, w)) < 45)) { opts.onEgg(near); return; }
		} else {
			// On the globe, a tap on a landmark goes there
			const edge = Math.acos(Math.min(1, R / camera.position.length()));
			let hit = -1, by = small ? 24 : 16;
			towns.forEach((t, i) => {
				if (!hasModel(t) || camera.position.angleTo(earth.spots[i]) > edge) return;
				const miss = missedBy((top) => w.copy(landmarkTop(i, top)).project(camera));
				if (miss < by) [hit, by] = [i, miss];
			});
			if (hit >= 0 && hit !== near) { takeOver(); visit(hit); return; }
		}
		ndc.set(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2);
		ray.setFromCamera(ndc, camera);
		if (view.dist > 3) {
			if (!ray.ray.intersectSphere(surface, v)) return;
			v.normalize();
		} else {
			// Close in the ground is as good as flat
			const down = -ray.ray.direction.dot(pos);
			if (down < 0.03) return;
			bearings(pos);
			const t = (view.dist * Math.cos(view.tilt)) / down;
			v.copy(pos).multiplyScalar(R).addScaledVector(heading, -Math.sin(view.tilt) * view.dist).addScaledVector(ray.ray.direction, t).normalize();
		}
		const twice = performance.now() - clickedAt < 350;
		clickedAt = performance.now();
		if (twice) {
			takeOver();
			goTo(v, null, view.dist * 0.3, view.bearing);
			return;
		}
		if (view.dist < 1) return;
		let best = -1, bestAngle = clamp(view.dist * 0.035, 0.3, small ? 9 : 5) / R; // fingers are less exact
		towns.forEach((t, i) => { const ang = t.pos.angleTo(v); if (ang < bestAngle) [best, bestAngle] = [i, ang]; });
		if (best >= 0) { takeOver(); visit(best); }
	};
	const onWheel = (e: WheelEvent) => { e.preventDefault(); zoomBy(Math.exp(clamp(e.deltaY, -80, 80) * (e.ctrlKey ? 0.012 : 0.004))); };
	const onMenu = (e: Event) => e.preventDefault();
	const MOVES = ["arrowleft", "arrowright", "arrowup", "arrowdown", "a", "d", "w", "s", "q", "e", "r", "f", "+", "=", "-"];
	const onKey = (e: KeyboardEvent) => {
		const k = e.key.toLowerCase();
		if (e.type === "keyup") { keys.delete(k); return; }
		if (e.metaKey || e.ctrlKey || e.altKey || !MOVES.includes(k)) return;
		// Leave the keys alone while a panel or button has focus
		if (root.clientWidth < window.innerWidth && !root.matches(":hover")) return; // on the home page they scroll, unless the mouse is here
		if (e.target instanceof Element && e.target.closest("button, input, select, [role=dialog]")) return;
		e.preventDefault();
		keys.add(k);
	};
	const onBlur = () => keys.clear();
	const onScroll = () => { scrolled = performance.now(); };
	el.addEventListener("pointerdown", onDown);
	el.addEventListener("pointermove", onMove);
	el.addEventListener("pointerup", onUp);
	el.addEventListener("pointercancel", onUp);
	el.addEventListener("wheel", onWheel, { passive: false });
	el.addEventListener("contextmenu", onMenu);
	// Reading a town's card counts as using the globe
	const TOUCHES = ["pointerdown", "pointermove", "wheel", "keydown"], panel = root.parentElement ?? root;
	TOUCHES.forEach((t) => panel.addEventListener(t, touch, { passive: true }));
	window.addEventListener("keydown", onKey);
	window.addEventListener("keyup", onKey);
	window.addEventListener("blur", onBlur);
	window.addEventListener("scroll", onScroll, { passive: true });

	/* Labels: only the few best towns in view, and never two on top of each other */
	const labelEls = new Map<number, HTMLButtonElement>();
	const makeLabel = (key: number, name: string, onClick: () => void) => {
		const l = document.createElement("button");
		l.type = "button";
		l.tabIndex = -1; // the passport lists every town for keyboards
		l.className = "globe-label";
		l.innerHTML = "<span class='globe-label-pin'></span><span class='globe-label-name'></span>";
		l.querySelector(".globe-label-name")!.textContent = name;
		l.addEventListener("click", () => { takeOver(); onClick(); l.blur(); });
		labels.appendChild(l);
		labelEls.set(key, l);
		return l;
	};
	// Put a badge, a check mark or a question mark on a label
	const wear = (l: HTMLButtonElement, known: boolean, plain?: string) => {
		const badge = known && plain ? opts.badgeFor(plain) : null, face = badge ?? (known ? "✓" : "?");
		if (l.dataset.face === face) return l;
		l.dataset.face = face;
		l.classList.toggle("is-found", known);
		const pin = l.querySelector(".globe-label-pin")!;
		pin.textContent = badge ? "" : face;
		if (badge) {
			const img = document.createElement("img");
			img.alt = "";
			img.onerror = () => { if (img.src !== plain) img.src = plain!; };
			img.src = badge;
			pin.appendChild(img);
		}
		return l;
	};
	const labelFor = (i: number) => {
		const l = labelEls.get(i) ?? makeLabel(i, towns[i].name, () => visit(i));
		if (!towns[i].current) return wear(l, found.has(i), towns[i].badge);
		if (!l.dataset.face) { // a house, found or not
			l.dataset.face = "home";
			l.classList.add("is-home");
			l.querySelector(".globe-label-name")!.insertAdjacentHTML("afterend", "<span class='globe-label-note'>Neil lives here</span>");
			l.querySelector(".globe-label-pin")!.innerHTML = "<svg viewBox='0 0 24 24' aria-hidden='true'><path d='M12 3 2.5 11h2.7v9.5h5v-6h3.6v6h5V11h2.7z' fill='currentColor'/></svg>";
		}
		return l;
	};
	/* In a city, each place Neil went gets its own label at its own spot */
	const places = towns.flatMap((t) => t.places.map((p) => ({ name: p.city ?? "", at: toVec(p.lat, p.lng), badge: p.badgeurl })));
	const placeLabel = (i: number) => wear(
		labelEls.get(-1 - i) ?? makeLabel(-1 - i, places[i].name, () => goTo(places[i].at, null, Math.min(view.dist, 0.014), view.bearing)),
		true, places[i].badge);
	let shown = new Set<number>();
	const playAt = { x: 0, y: 0 };
	let width = 1, height = 1;
	const updateLabels = () => {
		const camDist = camera.position.length();
		const edge = Math.acos(Math.min(1, R / camDist));
		const planet = view.dist > PLANET, inCity = cityMix > 0.5;
		const taken: [number, number, number, number][] = [], stands: { i: number; x: number; y: number; tall: number; score: number }[] = [];
		const picks: { i: number; x: number; y: number; score: number }[] = [];
		const add = (i: number, score: number) => {
			if (v.z > 1 || Math.abs(v.x) > 0.96 || Math.abs(v.y) > 0.94) return;
			if ((0.5 - v.y * 0.5) * height < (small ? 170 : width <= 860 ? 100 : 0)) return; // the credits and buttons are up there
			picks.push({ i, x: (v.x * 0.5 + 0.5) * width, y: (0.5 - v.y * 0.5) * height, score });
		};
		if (inCity) places.forEach((p, i) => {
			const away = pos.angleTo(p.at) * R;
			if (away > 0.4) return;
			city.project(p.at, 30 + view.dist * 1500, v);
			add(-1 - i, away * 100 - (p.badge ? 4 : 0) - (shown.has(-1 - i) ? 1 : 0));
		});
		else towns.forEach((t, i) => {
			const lift = earth.townHeight[i] + 0.05 + Math.min(0.3, view.dist * 0.06);
			if (camera.position.angleTo(t.pos) > edge + Math.acos(R / (R + lift)) * 0.6) return;
			const away = pos.angleTo(t.pos) * R;
			const model = hasModel(t);
			if (model) { // the model stands in for the pin, with its name underneath
				if (camera.position.angleTo(t.pos) > edge) return;
				const foot = w.copy(landmarkTop(i, 0)).project(camera);
				const x = (foot.x * 0.5 + 0.5) * width, y = (0.5 - foot.y * 0.5) * height;
				const tall = y - (0.5 - landmarkTop(i, 1).project(camera).y * 0.5) * height;
				if (Math.abs(foot.x) > 1 || Math.abs(foot.y) > 1) return;
				taken.push([x - 13, y - Math.max(tall, 12), x + 13, y]);
				if (!t.current) { stands.push({ i, x, y, tall: Math.max(tall, 12), score: (shown.has(i) ? -5 : 0) - t.places.length * 0.12 - (flight?.town === i ? 60 : 0) }); return; }
			}
			if (!planet && away > Math.max(30, view.dist * 2) && !t.current) return;
			if (model) landmarkTop(i, 1.1).project(camera); else v.copy(t.pos).multiplyScalar(R + lift).project(camera);
			add(i, (planet ? -t.places.length * 0.12 : away) - t.rank * 4 - (t.current ? 200 : 0) - (shown.has(i) ? 5 : 0) - (flight?.town === i ? 60 : 0));
		});
		picks.sort((p1, p2) => p1.score - p2.score);
		const free = (a: number, b: number, c: number, d: number, but?: number) => a > 2 && c < width - 2 && !taken.some((o, k) => k !== but && a < o[2] && c > o[0] && b < o[3] && d > o[1]);
		const home = picks.find((p) => p.i >= 0 && towns[p.i].current);
		if (home) taken.push([home.x - 55, home.y - 85, home.x + 55, home.y]);
		// Every favorite's name goes wherever it fits: under the model, beside it or above
		stands.sort((p1, p2) => p1.score - p2.score);
		const named = stands.map((p) => {
			const half = Math.min(130, towns[p.i].name.length * 7 + 6) / 2, up = p.y - p.tall / 2;
			const spot = ([[p.x, p.y + 1], [p.x + half + 14, up - 8], [p.x - half - 14, up - 8], [p.x, p.y - p.tall - 17]] as const).find(([x, y]) => free(x - half, y, x + half, y + 16));
			if (spot) taken.push([spot[0] - half, spot[1], spot[0] + half, spot[1] + 16]);
			return { ...p, spot };
		});
		const kept: typeof picks = [];
		const max = inCity || !planet ? (small ? 6 : 9) : small ? 2 : 5;
		for (const p of picks) {
			if (kept.length >= max) break;
			if (p.i < 0 && opts.playButton.classList.contains("is-shown") && Math.hypot(p.x - playAt.x, p.y - playAt.y) < 60) continue;
			if (p.i < 0 && kept.some((o) => places[-1 - o.i].name === places[-1 - p.i].name)) continue;
			if (!inCity && p !== home && !free(p.x - 45, p.y - 58, p.x + 45, p.y)) continue;
			if (kept.every((o) => Math.abs(o.x - p.x) > (small ? 92 : 120) || Math.abs(o.y - p.y) > 62)) kept.push(p);
		}
		const next = new Set([...kept, ...named].map((k) => k.i));
		for (const i of shown) if (!next.has(i)) labelEls.get(i)!.classList.remove("is-shown");
		for (const k of kept) {
			const l = k.i < 0 ? placeLabel(-1 - k.i) : labelFor(k.i);
			l.style.transform = `translate(${k.x.toFixed(1)}px, ${k.y.toFixed(1)}px) translate(-50%, -100%)`;
			l.classList.add("is-shown");
			l.classList.remove("is-model", "is-nameless");
		}
		for (const k of named) {
			const l = labelFor(k.i), [x, y] = k.spot ?? [k.x, k.y - k.tall];
			l.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, 0)`;
			l.classList.add("is-shown", "is-model");
			l.classList.toggle("is-nameless", !k.spot);
		}
		shown = next;
		/* The play button */
		let over = false;
		if (inCity && near !== null) {
			const best = VIEWS[towns[near].name], at = modelSpot(towns[near]) ?? beamFor(towns[near])?.at ?? (best && [best[0], best[1]] as const);
			city.project(at ? toVec(at[0], at[1]) : towns[near].pos, landmarkSize(towns[near], view.dist * KM * 1000) * 1.25, v);
			const x = (v.x * 0.5 + 0.5) * width, y = (0.5 - v.y * 0.5) * height;
			over = v.z < 1 && x > 30 && x < width - 30 && y > 30 && y < height - 30;
			playAt.x = x; playAt.y = y;
			if (over) opts.playButton.style.transform = `translate(${x.toFixed(1)}px, ${Math.max(y, 120).toFixed(1)}px) translate(-50%, -100%)`;
		}
		opts.playButton.classList.toggle("is-shown", over);
	};

	const resize = () => {
		wake();
		width = root.clientWidth || 1; height = root.clientHeight || 1;
		const ratio = Math.min(window.devicePixelRatio, small ? 1.5 : 2) * quality;
		renderer.setPixelRatio(ratio);
		renderer.setSize(width, height);
		frame.setSize(Math.round(width * ratio), Math.round(height * ratio));
		cityFrame.setSize(frame.width, frame.height);
		earth.size.set(frame.width, frame.height);
		camera.aspect = width / height;
		camera.fov = camera.aspect < 1 ? 64 : 50;
		camera.updateProjectionMatrix();
	};
	const watcher = new ResizeObserver(resize);
	watcher.observe(root);
	resize();

	/* Frame */
	const held = (...names: string[]) => names.some((k) => keys.has(k));
	const step = (dt: number) => {
		if (keys.size) {
			const slide = height * 0.55 * dt, side = Number(held("arrowleft", "a")) - Number(held("arrowright", "d")), fore = Number(held("arrowup", "w")) - Number(held("arrowdown", "s"));
			if (side || fore) pan(side * slide, fore * slide);
			const turn = Number(held("e")) - Number(held("q")), lean = Number(held("r")) - Number(held("f")), closer = Number(held("-")) - Number(held("+", "="));
			if (turn || lean) rotateBy(turn * dt * 1.2, lean * dt * 0.8);
			if (closer) zoomBy(Math.exp(closer * dt * 1.6));
		}
		if (flight) glide.x = glide.y = 0;
		if (!pointers.size && Math.hypot(glide.x, glide.y) > 20) {
			pan(glide.x * dt, glide.y * dt);
			glide.x *= Math.exp(-3.2 * dt); glide.y *= Math.exp(-3.2 * dt);
		}
		if (flight) {
			flight.t = Math.min(1, flight.t + dt / flight.secs);
			const t = flight.t, e = t * t * t * (t * (t * 6 - 15) + 10), over = THREE.MathUtils.smootherstep(t, 0.12, 0.88);
			const angle = flight.from.angleTo(flight.to);
			if (angle > 1e-7) pos.copy(flight.from).applyAxisAngle(v.crossVectors(flight.from, flight.to).normalize(), angle * over).normalize();
			view.dist = Math.exp(THREE.MathUtils.lerp(flight.d0, flight.d1, e) + flight.rise * 4 * e * (1 - e));
			view.bearing = THREE.MathUtils.lerp(flight.b0, flight.b1, e);
			if (t >= 1) { settle(); }
		} else {
			if (touring) {
				goal.bearing += dt * 0.07;
				lingered += dt;
				if (lingered > LINGER) nextStop();
			}
			if (goal.dist > PLANET && !turning) goal.bearing = damp(goal.bearing, Math.round(goal.bearing / (2 * Math.PI)) * 2 * Math.PI, 2, dt); // from space, north is up
			const ease = 1 - Math.exp(-11 * dt);
			pos.lerp(goal.pos, ease).normalize();
			view.dist = Math.exp(THREE.MathUtils.lerp(Math.log(view.dist), Math.log(goal.dist), ease));
			view.bearing = THREE.MathUtils.lerp(view.bearing, goal.bearing, ease);
		}
		view.tilt = damp(view.tilt, tiltAt(view.dist, goal.tilt), flight ? 6 : 11, dt);

		/* Towns */
		let best: number | null = null, away = view.dist < 4 ? NEAR : 0;
		if (away) towns.forEach((t, i) => {
			const d = pos.angleTo(t.pos) * R - (i === near ? 0.3 : 0);
			if (d < away) [best, away] = [i, d];
		});
		near = best;
		if (near !== null && engaged && !flight && !found.has(near)) discover(near);
	};

	const placeCamera = () => {
		bearings(pos);
		// The globe's hills are taller than life, so its camera stays back while the city's goes on down
		const dist = Math.max(view.dist, 0.3), base = earth.heightAt(pos);
		const eye = camera.position.copy(pos).multiplyScalar(R + base + Math.cos(view.tilt) * dist).addScaledVector(heading, -Math.sin(view.tilt) * dist);
		camera.up.copy(heading).multiplyScalar(Math.cos(view.tilt)).addScaledVector(pos, Math.sin(view.tilt));
		v.copy(pos).multiplyScalar(R + base);
		// Keep out of hillsides, without turning the view
		const floor = R + earth.heightAt(w.copy(eye).normalize()) + 0.05, lift = floor - eye.length();
		if (lift > 0) { eye.addScaledVector(pos, lift); v.addScaledVector(pos, lift); }
		camera.lookAt(v);
		const k = THREE.MathUtils.smoothstep(Math.log(view.dist), Math.log(14), Math.log(130));
		uSpace.value = k;
		camera.near = clamp(dist * 0.08, 0.02, 20);
		camera.updateProjectionMatrix();
		camera.updateMatrixWorld();
	};

	let raf = 0, last = performance.now();
	const tick = (now: number) => {
		if (stopped) return;
		raf = requestAnimationFrame(tick);
		if (flight || touring || keys.size || pointers.size || city.tiles.waiting) wake();
		// Count only time on screen, so a tab left in the background is where you left it
		untouched += Math.min(now - ticked, 100);
		ticked = now;
		if (flight || touring || pointers.size) touch();
		if (untouched > DRIFT) {
			touch();
			if (!isPlanet() && !document.querySelector("[role=dialog]")) goTo(pos, null, OUT, 0, OPENING);
		}
		if (now > awake || now - scrolled < 200) return; // hold still while the page scrolls, too
		const dt = clamp((now - last) / 1000, 0, 0.05);
		// A gap over a tenth of a second is a paused tab, not a slow frame
		if (now - last < 100) {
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
		uTime.value += dt;
		night.value = damp(night.value, night.goal, 3, dt);
		palette.ease(theme, night.value, 1 - Math.exp(-6 * dt));

		step(dt);
		placeCamera();
		earth.update({ camera, time: uTime.value, space: uSpace.value, pos, close: cityMix, found });
		// Real streets fade in from about 60 km up
		if (view.dist < 1.6) {
			city.update({ pos, heading, dist: view.dist * KM * 1000, tilt: view.tilt, fov: camera.fov, aspect: camera.aspect, time: uTime.value, sun: earth.sunDir, lit: earth.lit });
			cityMix = (1 - THREE.MathUtils.smoothstep(Math.log(view.dist), Math.log(0.5), Math.log(0.95))) * city.ready;
		} else if (cityMix > 0 || city.ready) { cityMix = 0; city.rest(); }
		starMat.opacity = night.value * 0.5;

		updateLabels();
		emit();

		renderer.setRenderTarget(frame);
		renderer.render(scene, camera);
		if (cityMix > 0) {
			renderer.setRenderTarget(cityFrame);
			renderer.setClearColor(0, 0);
			renderer.shadowMap.enabled = true;
			renderer.render(city.scene, city.camera);
			renderer.setClearColor(0, 1);
		}
		blendMat.uniforms.uCityMix.value = cityMix;
		renderer.setRenderTarget(null);
		renderer.render(canvasScene, camera);
	};
	if (!small) visit(start, OPENING); // open on the whole planet, then drop in at home. Phones stay out, with a globe to spin
	last = performance.now();
	raf = requestAnimationFrame(tick);

	return {
		setArt(art: string) { theme = themeFor(art); wake(); },
		setDark(on: boolean) { night.goal = on ? 1 : 0; wake(); },
		setPlanetView,
		zoom(f: number) { zoomBy(f); },
		tilt(by: number) { rotateBy(0, by); },
		faceNorth() { takeOver(); goal.bearing = Math.round(goal.bearing / (2 * Math.PI)) * 2 * Math.PI; },
		flyTo(i: number) { takeOver(); visit(i); },
		setTour(on: boolean) {
			takeOver();
			touring = on;
			engaged = !on;
			if (on) nextStop();
		},
		dispose() {
			stopped = true;
			cancelAnimationFrame(raf);
			watcher.disconnect();
			TOUCHES.forEach((t) => panel.removeEventListener(t, touch));
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("keyup", onKey);
			window.removeEventListener("blur", onBlur);
			window.removeEventListener("scroll", onScroll);
			scene.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.LineSegments) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
			canvasQuad.geometry.dispose();
			blendMat.dispose();
			earth.dispose();
			city.dispose();
			cityFrame.dispose();
			frame.dispose();
			renderer.dispose();
			el.remove();
			labels.replaceChildren();
		},
	};
}

export type GlobeEngine = Awaited<ReturnType<typeof createGlobe>>;
