import * as THREE from "three";
import { toVec, R, type Town } from "./planet";
import { beamFor, createBeams } from "./beams";
import { createModels, hasModel, landmarkAt } from "./models";
import type { Palette } from "./themes";
import { airFrag, airVert, landFrag, landVert, markFrag, markVert } from "./earthShaders";

const ROOT = "/static/globe/earth/";
const RELIEF = 1.55; // units for 8,848 m, about eleven times life
const WINDOW = 4;
// Close-up tiles that hold land, as written by scripts/globe_earth.py. One hex digit pair
// per column, a bit per row.
const TILES = ["83", "8b", "87", "8f", "ff", "ff", "b3", "8f", "bf", "bf", "ff", "cf", "df", "ff", "f7", "f3"].map((h) => parseInt(h, 16));
// Sharper tiles around the places on the map, as listed by scripts/globe_close.py
const CLOSE = new Set((
	"3-12 4-12 9-6 9-7 9-8 10-6 10-7 10-8 10-9 11-6 11-7 11-8 11-9 11-10 12-7 12-8 12-9 12-10 12-11 13-8 13-9 13-12 14-7 14-8 " +
	"14-9 14-10 15-7 15-8 15-9 15-10 15-13 16-7 16-8 16-9 16-10 16-12 16-13 16-14 17-7 17-8 17-9 17-10 17-11 17-12 17-13 17-14 18-7 18-8 " +
	"18-9 18-10 18-11 18-12 18-14 18-17 18-18 19-7 19-8 19-12 19-18 19-21 19-22 20-12 21-21 21-22 23-19 23-20 24-19 24-20 27-4 28-4 29-4 29-8 " +
	"29-9 30-5 30-6 30-8 30-9 30-10 31-5 31-6 31-7 31-8 31-9 32-6 32-7 32-8 32-9 33-5 33-6 33-7 33-8 33-9 34-5 34-6 34-7 34-8 " +
	"34-9 35-5 35-7 35-8 35-9 36-5 36-8 36-9 37-5 37-8 44-12 45-10 45-11 45-12 45-13 45-14 46-10 46-11 46-12 46-13 47-10 47-11 49-12 49-13 " +
	"49-14 50-13 52-8 52-9 53-8 53-9 53-10 53-11 54-8 54-9 54-11 55-9 55-10 55-11 56-9 57-9 57-10 58-21 58-22 59-21 61-23 61-24 62-22 62-23 " +
	"62-24 63-22 63-23"
).split(" "));

// A 4x4 window of tiles around the spot in view, in one texture that wraps. Each slot holds a
// tile's id and how far it has faded in.
function tileWindow(renderer: THREE.WebGLRenderer, name: string, cols: number, rows: number, px: number, has: (x: number, y: number) => boolean) {
	const texture = new THREE.DataTexture(null, px * WINDOW, px * WINDOW);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
	texture.minFilter = THREE.LinearMipmapLinearFilter;
	texture.magFilter = THREE.LinearFilter;
	texture.generateMipmaps = true;
	texture.anisotropy = 8;
	texture.needsUpdate = true;
	const slots = Array.from({ length: WINDOW * WINDOW }, () => new THREE.Vector2(-1, 0));
	const wanted = new Array<number>(WINDOW * WINDOW).fill(-1);
	let closed = false;
	const fetchTile = async (slot: number, x: number, y: number) => {
		const id = x + y * cols;
		try {
			const blob = await (await fetch(`${ROOT}${name}-${x}-${y}.webp`)).blob();
			const bitmap = await createImageBitmap(blob, { resizeWidth: px, resizeHeight: px, colorSpaceConversion: "none", premultiplyAlpha: "none" });
			if (closed || wanted[slot] !== id) { bitmap.close(); return; }
			const t = new THREE.Texture(bitmap);
			t.flipY = false;
			slots[slot].set(-1, 0);
			renderer.copyTextureToTexture(t, texture, null, new THREE.Vector2((x % WINDOW) * px, (y % WINDOW) * px));
			bitmap.close();
			slots[slot].set(id, 0);
		} catch { wanted[slot] = -1; } // offline or missing: the coarser image still covers it
	};
	return {
		texture, slots,
		move(d: THREE.Vector3) {
			const u = (Math.atan2(-d.z, d.x) / (2 * Math.PI) + 0.5) * cols, w = (0.5 - Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) / Math.PI) * rows;
			const x0 = Math.floor(u - WINDOW / 2 + 0.5), y0 = THREE.MathUtils.clamp(Math.floor(w - WINDOW / 2 + 0.5), 0, rows - WINDOW);
			for (let i = 0; i < WINDOW; i++) for (let j = 0; j < WINDOW; j++) {
				const x = (x0 + i + cols) % cols, y = y0 + j, slot = (x % WINDOW) + WINDOW * (y % WINDOW), id = x + y * cols;
				if (wanted[slot] === id || !has(x, y)) continue;
				wanted[slot] = id;
				void fetchTile(slot, x, y);
			}
		},
		dispose() { closed = true; texture.dispose(); },
	};
}

export interface EarthFrame {
	camera: THREE.PerspectiveCamera;
	time: number;
	space: number; // 0 near the ground, 1 in planet view
	pos: THREE.Vector3;
	close: number; // how much of a real city is showing
	found: Set<number>;
}

export async function createEarth(renderer: THREE.WebGLRenderer, towns: Town[], small: boolean, palette: Palette) {
	const loader = new THREE.TextureLoader();
	const load = async (name: string, srgb = false) => {
		const t = await loader.loadAsync(`${ROOT}${name}.webp`);
		t.wrapS = THREE.RepeatWrapping;
		t.anisotropy = srgb ? 8 : 2;
		if (srgb) t.colorSpace = THREE.SRGBColorSpace;
		return t;
	};
	const [base, height, water, night] = await Promise.all([load("base", true), load("height"), load("water"), load("night")]);

	// The same elevation on this side, for the camera and the markers
	const hc = document.createElement("canvas");
	hc.width = 2048; hc.height = 1024;
	const hx = hc.getContext("2d", { willReadFrequently: true })!;
	hx.drawImage(height.image as CanvasImageSource, 0, 0, 2048, 1024);
	const hd = hx.getImageData(0, 0, 2048, 1024).data;
	const sample = (x: number, y: number) => hd[(Math.max(0, Math.min(1023, y)) * 2048 + ((x + 2048) % 2048)) * 4] / 255;
	let relief = RELIEF;
	const heightAt = (d: THREE.Vector3) => {
		const x = (Math.atan2(-d.z, d.x) / (2 * Math.PI) + 0.5) * 2048 - 0.5, y = (0.5 - Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) / Math.PI) * 1024 - 0.5;
		const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
		const h = (sample(x0, y0) * (1 - fx) + sample(x0 + 1, y0) * fx) * (1 - fy) + (sample(x0, y0 + 1) * (1 - fx) + sample(x0 + 1, y0 + 1) * fx) * fy;
		return h * h * relief;
	};

	const px = small ? 675 : 1350;
	const middle = tileWindow(renderer, "tile", 16, 8, px, (x, y) => (TILES[x] & (1 << y)) !== 0);
	const sharp = tileWindow(renderer, "close", 64, 32, px, (x, y) => CLOSE.has(`${x}-${y}`));

	const u = {
		...palette.uniforms, uSway: palette.uSway, uNightly: palette.uNightly, uSize: { value: new THREE.Vector2(1, 1) },
		uBase: { value: base }, uHeight: { value: height }, uWaterMap: { value: water }, uNight: { value: night },
		uDetail: { value: middle.texture }, uSlots: { value: middle.slots }, uClose: { value: sharp.texture }, uCloseSlots: { value: sharp.slots },
		uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uTime: { value: 0 }, uSpace: { value: 0 }, uRelief: { value: RELIEF },
		uCenter: { value: new THREE.Vector3() }, uEast: { value: new THREE.Vector3() }, uNorth: { value: new THREE.Vector3() }, uReach: { value: 1 },
	};
	const group = new THREE.Group();

	/* Ground: rings around the point below the camera, finest in the middle */
	const spokes = small ? 200 : 360, rings = small ? 150 : 260;
	const polar = new Float32Array((spokes + 1) * (rings + 1) * 2);
	const index: number[] = [];
	for (let r = 0, o = 0; r <= rings; r++) for (let s = 0; s <= spokes; s++) {
		polar[o++] = r / rings; polar[o++] = (s / spokes) * Math.PI * 2;
		if (r < rings && s < spokes) { const a = r * (spokes + 1) + s, b = a + spokes + 1; index.push(a, b, a + 1, a + 1, b, b + 1); }
	}
	const landGeo = new THREE.BufferGeometry();
	landGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array((polar.length / 2) * 3), 3));
	landGeo.setAttribute("aPolar", new THREE.BufferAttribute(polar, 2));
	landGeo.setIndex(index);
	const land = new THREE.Mesh(landGeo, new THREE.ShaderMaterial({ vertexShader: landVert, fragmentShader: landFrag, uniforms: u, side: THREE.DoubleSide }));

	const sky = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 6), new THREE.ShaderMaterial({
		vertexShader: airVert, fragmentShader: airFrag, uniforms: u, side: THREE.BackSide, depthWrite: false,
	}));
	sky.renderOrder = 0.5; // after the ground

	/* Town markers: a soft ring on the ground, in its beam's color if it has one */
	const ringGeo = new THREE.RingGeometry(0.185, 0.21, 64).rotateX(-Math.PI / 2);
	ringGeo.setAttribute("aFade", new THREE.BufferAttribute(new Float32Array(ringGeo.attributes.position.count).fill(0.9), 1));
	const markMat = new THREE.ShaderMaterial({ vertexShader: markVert, fragmentShader: markFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide });
	const ringMesh = new THREE.InstancedMesh(ringGeo, markMat, towns.length);
	const beams = createBeams(towns, palette, 1.2), lit: number[] = [];
	ringMesh.renderOrder = 2;
	const models = createModels(towns, palette, u.uSunDir), modelTall = towns.map(() => 0), modelUp = towns.map((t) => t.pos.clone());
	// Landmarks and beams stand where the real ones do, and the ring goes around the landmark
	const spots = towns.map((t) => { const at = landmarkAt(t); return at ? toVec(...at) : t.pos; });
	const beamAt = towns.map((t, i) => { const at = beamFor(t)?.at; return at ? toVec(...at) : spots[i]; }), beamHeight = beamAt.map((p) => heightAt(p));
	const front = new THREE.Vector3(), aside = new THREE.Vector3(), back = new THREE.Vector3();
	// Close neighbors, like Florence and Venice, are drawn smaller so both can be seen
	const spare = towns.map((t, i) => (hasModel(t) ? Math.min(...spots.filter((_, j) => j !== i && hasModel(towns[j])).map((o) => o.angleTo(spots[i]))) * R * 1.4 : 0));
	const ringColor = towns.map((t) => { const beam = beamFor(t); return beam ? new THREE.Color(beam.colors[0]) : palette.uniforms.uFound.value; });
	const eastOf = spots.map((p) => new THREE.Vector3(0, 1, 0).cross(p).normalize()), northOf = spots.map((p, i) => p.clone().cross(eastOf[i]));
	const townHeight = spots.map((p) => heightAt(p));
	const upright = towns.map((_, i) => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), spots[i]));

	/* A sky for glass and water in the cities to reflect */
	const room = new THREE.Scene();
	const dome = new THREE.SphereGeometry(10, 24, 16), shade: number[] = [];
	const dp = dome.attributes.position as THREE.BufferAttribute;
	const mixC = new THREE.Color();
	for (let i = 0; i < dp.count; i++) {
		const y = dp.getY(i) / 10;
		if (y > 0) mixC.lerpColors(new THREE.Color("#ffffff").multiplyScalar(1.7), new THREE.Color("#1c4a94"), Math.pow(y, 0.55));
		else mixC.lerpColors(new THREE.Color("#8e9aa0"), new THREE.Color("#2c3436"), Math.pow(-y, 0.4));
		shade.push(mixC.r, mixC.g, mixC.b);
	}
	dome.setAttribute("color", new THREE.Float32BufferAttribute(shade, 3));
	const domeMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
	room.add(new THREE.Mesh(dome, domeMat));
	const pmrem = new THREE.PMREMGenerator(renderer);
	const env = pmrem.fromScene(room, 0.02);
	pmrem.dispose(); dome.dispose(); domeMat.dispose();

	const cc = document.createElement("canvas");
	const CW = 2700, CH = 1350;
	cc.width = CW; cc.height = CH;
	const cx = cc.getContext("2d", { willReadFrequently: true })!;
	cx.drawImage(base.image as CanvasImageSource, 0, 0, CW, CH);
	const photo = cx.getImageData(0, 0, CW, CH).data;
	// How wooded the photo looks near a spot, 0 to 1: forests are its darkest ground. The street map often leaves forests out.
	const woodsAt = (lat: number, lng: number) => {
		const x = ((lng + 180) / 360) * CW - 0.5, y = (0.5 - lat / 180) * CH - 0.5;
		let sum = 0, all = 0;
		for (let j = -1; j <= 2; j++) for (let i = -1; i <= 2; i++) {
			const px = Math.floor(x) + i, py = Math.max(0, Math.min(CH - 1, Math.floor(y) + j)), at = (py * CW + ((px + CW) % CW)) * 4;
			const [r, g, b] = photo.subarray(at, at + 3), weight = Math.max(0, 2 - Math.hypot(px - x, py - y));
			if (b > g || g < 15 || !weight) continue; // sea says nothing about the land beside it
			sum += weight * THREE.MathUtils.smoothstep(g / (r + 1), 0.82, 0.96) * (1 - THREE.MathUtils.smoothstep(g, 42, 64)); all += weight;
		}
		return all ? sum / all : 0;
	};

	group.add(sky, land, ringMesh, beams.mesh, models.group);
	for (const o of [sky, land, ringMesh]) o.frustumCulled = false;

	const UP = new THREE.Vector3(0, 1, 0);
	const overhead = new THREE.Vector3(), east = new THREE.Vector3(), slant = new THREE.Vector3(), tmp = new THREE.Vector3(), size = new THREE.Vector3(), m = new THREE.Matrix4();
	let windowTimer = 0, last = 0;

	return {
		group, woodsAt, heightAt, size: u.uSize.value, env: env.texture, sunDir: u.uSunDir.value,
		spots, townHeight, modelTall, modelUp, lit,
		update(f: EarthFrame) {
			const dt = Math.min(0.1, Math.max(0, f.time - last));
			last = f.time;
			u.uTime.value = f.time;
			u.uSpace.value = f.space;

			/* The sun keeps its place in the local sky, mid-afternoon. Night only changes the colors. */
			overhead.copy(f.pos);
			east.crossVectors(UP, overhead).normalize();
			slant.copy(east).multiplyScalar(-0.75).addScaledVector(tmp.crossVectors(overhead, east), THREE.MathUtils.clamp(-overhead.y * 4, -1, 1) * 0.65).normalize();
			const angle = THREE.MathUtils.lerp(0.95, 0.8, f.space);
			u.uSunDir.value.copy(overhead).multiplyScalar(Math.cos(angle)).addScaledVector(slant, Math.sin(angle)).normalize();

			// Hills shrink to nearly life size behind a city, to match it
			u.uRelief.value = relief = RELIEF * palette.relief.value * THREE.MathUtils.lerp(1, 0.14, f.close);
			ringMesh.visible = beams.mesh.visible = models.group.visible = f.close < 0.5;

			/* Rings sit under the camera and reach just past the horizon */
			const c = f.camera.position, far = c.length();
			u.uCenter.value.copy(c).normalize();
			u.uEast.value.crossVectors(UP, u.uCenter.value).normalize();
			u.uNorth.value.crossVectors(u.uCenter.value, u.uEast.value);
			u.uReach.value = Math.acos(Math.min(1, R / far)) + 0.17;

			windowTimer -= dt;
			if (windowTimer <= 0) { windowTimer = 0.3; middle.move(f.pos); sharp.move(f.pos); }
			for (const s of [...middle.slots, ...sharp.slots]) if (s.x >= 0 && s.y < 1) s.y = Math.min(1, s.y + dt * 2);

			towns.forEach((t, i) => {
				const known = f.found.has(i), pulse = known ? 1 : 1 + 0.16 * Math.sin(f.time * 2.4 + i);
				const grow = (1 + t.rank * 0.18) * (1 + f.space * 3.2);
				tmp.copy(beamAt[i]).multiplyScalar(R + beamHeight[i] + 0.05);
				// A beam shoots up when its town is found
				lit[i] = lit[i] === undefined ? Number(known) : THREE.MathUtils.damp(lit[i], Number(known), 2.2, dt);
				beams.place(i, tmp, beamAt[i], eastOf[i], northOf[i], (1.8 + t.rank * 0.3) * (1 + f.space * 6), lit[i], f.time);
				tmp.copy(spots[i]).multiplyScalar(R + townHeight[i] + 0.05);
				ringMesh.setMatrixAt(i, m.compose(tmp, upright[i], size.setScalar(grow * pulse * (known ? 0.8 : 1))));
				ringMesh.setColorAt(i, ringColor[i]);
				if (!hasModel(t)) return;
				// About as tall on screen from anywhere
				const full = c.distanceTo(tmp) * THREE.MathUtils.lerp(0.065, 0.024, f.space);
				modelTall[i] = THREE.MathUtils.clamp(spare[i], full * 0.65, full);
				if (c.angleTo(spots[i]) > u.uReach.value) models.hide(i); else {
					// From space they stand up straight and face the camera, since a roof says little
					modelUp[i].set(0, 1, 0).applyQuaternion(f.camera.quaternion).lerp(spots[i], 1 - 0.85 * f.space).normalize();
					front.copy(northOf[i]).negate().lerp(slant.copy(c).sub(tmp).normalize(), f.space);
					aside.crossVectors(modelUp[i], front).normalize();
					models.place(i, tmp, modelUp[i], aside, back.crossVectors(modelUp[i], aside), modelTall[i], f.time);
				}
			});
			ringMesh.instanceMatrix.needsUpdate = ringMesh.instanceColor!.needsUpdate = true;
			beams.commit();
		},
		dispose() {
			middle.dispose();
			sharp.dispose();
			for (const t of [base, height, water, night]) t.dispose();
			env.dispose();
			ringMesh.dispose(); beams.dispose(); models.dispose();
		},
	};
}

export type Earth = Awaited<ReturnType<typeof createEarth>>;
