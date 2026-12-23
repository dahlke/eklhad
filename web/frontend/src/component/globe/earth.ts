import * as THREE from "three";
import { R, type Town } from "./planet";
import { airFrag, airVert, cityFrag, cityVert, cloudFrag, cloudVert, landFrag, landVert, markFrag, markVert } from "./earthShaders";
import { makeUfo } from "./ufo";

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

// Tiling 3D noise. Red is billowy and broad, green is fine, and all three wobble normals.
function noiseVolume() {
	const S = 64;
	const data = new Uint8Array(S ** 3 * 4);
	let seed = 7;
	const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
	const worley = (cells: number) => {
		const pts = new Float32Array(cells ** 3 * 3).map(rnd);
		const w = S / cells;
		return (x: number, y: number, z: number) => {
			const px = x / w, py = y / w, pz = z / w;
			const cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz);
			let best = 9;
			for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) {
				const o = (((cx + i + cells) % cells) * cells + ((cy + j + cells) % cells)) * cells + ((cz + k + cells) % cells);
				const dx = cx + i + pts[o * 3] - px, dy = cy + j + pts[o * 3 + 1] - py, dz = cz + k + pts[o * 3 + 2] - pz;
				const d = dx * dx + dy * dy + dz * dz;
				if (d < best) best = d;
			}
			return 1 - Math.min(1, Math.sqrt(best));
		};
	};
	const a = worley(4), b = worley(8), c = worley(16);
	for (let z = 0, o = 0; z < S; z++) for (let y = 0; y < S; y++) for (let x = 0; x < S; x++, o += 4) {
		const lo = a(x, y, z), mid = b(x, y, z), hi = c(x, y, z);
		data[o] = 255 * (lo * 0.6 + mid * 0.28 + hi * 0.12);
		data[o + 1] = 255 * (mid * 0.45 + hi * 0.55);
		data[o + 2] = 255 * (lo * 0.3 + hi * 0.7);
		data[o + 3] = 255;
	}
	const tex = new THREE.Data3DTexture(data, S, S, S);
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.magFilter = THREE.LinearFilter;
	tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
	tex.generateMipmaps = true;
	tex.needsUpdate = true;
	return tex;
}

// A 4x4 window of tiles around the saucer, in one texture that wraps. Each slot holds a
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
	space: number; // 0 beside the plane, 1 in planet view
	night: number;
	pos: THREE.Vector3;
	orbit: THREE.Vector3;
	plane: THREE.Vector3;
	planeScale: number;
	found: Set<number>;
}

export async function createEarth(renderer: THREE.WebGLRenderer, towns: Town[], small: boolean) {
	const loader = new THREE.TextureLoader();
	const load = async (name: string, srgb = false) => {
		const t = await loader.loadAsync(`${ROOT}${name}.webp`);
		t.wrapS = THREE.RepeatWrapping;
		t.anisotropy = srgb ? 8 : 2;
		if (srgb) t.colorSpace = THREE.SRGBColorSpace;
		return t;
	};
	const [base, height, water, night, clouds] = await Promise.all([load("base", true), load("height"), load("water"), load("night"), load("clouds")]);

	// The same elevation on this side, for the plane's altitude and the markers
	const hc = document.createElement("canvas");
	hc.width = 2048; hc.height = 1024;
	const hx = hc.getContext("2d", { willReadFrequently: true })!;
	hx.drawImage(height.image as CanvasImageSource, 0, 0, 2048, 1024);
	const hd = hx.getImageData(0, 0, 2048, 1024).data;
	const sample = (x: number, y: number) => hd[(Math.max(0, Math.min(1023, y)) * 2048 + ((x + 2048) % 2048)) * 4] / 255;
	const heightAt = (d: THREE.Vector3) => {
		const x = (Math.atan2(-d.z, d.x) / (2 * Math.PI) + 0.5) * 2048 - 0.5, y = (0.5 - Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) / Math.PI) * 1024 - 0.5;
		const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
		const h = (sample(x0, y0) * (1 - fx) + sample(x0 + 1, y0) * fx) * (1 - fy) + (sample(x0, y0 + 1) * (1 - fx) + sample(x0 + 1, y0 + 1) * fx) * fy;
		return h * h * RELIEF;
	};

	const px = small ? 675 : 1350;
	const middle = tileWindow(renderer, "tile", 16, 8, px, (x, y) => (TILES[x] & (1 << y)) !== 0);
	const sharp = tileWindow(renderer, "close", 64, 32, px, (x, y) => CLOSE.has(`${x}-${y}`));

	const u = {
		uBase: { value: base }, uHeight: { value: height }, uWater: { value: water }, uNight: { value: night }, uClouds: { value: clouds },
		uDetail: { value: middle.texture }, uSlots: { value: middle.slots }, uClose: { value: sharp.texture }, uCloseSlots: { value: sharp.slots }, uNoise: { value: noiseVolume() },
		uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uTime: { value: 0 }, uSpace: { value: 0 }, uAirHeight: { value: 1.15 }, uRelief: { value: RELIEF },
		uCenter: { value: new THREE.Vector3() }, uEast: { value: new THREE.Vector3() }, uNorth: { value: new THREE.Vector3() }, uReach: { value: 1 },
		uPlane: { value: new THREE.Vector3() }, uPlaneSize: { value: 1 },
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

	const cloudMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(102.45, 40), new THREE.ShaderMaterial({
		vertexShader: cloudVert, fragmentShader: cloudFrag, uniforms: u, defines: { STEPS: small ? 8 : 14 },
		transparent: true, premultipliedAlpha: true, depthWrite: false,
		blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
	}));
	cloudMesh.renderOrder = 1;

	/* Cities: more and taller blocks where there is more to see, and none in the water */
	const wc = document.createElement("canvas");
	wc.width = 4096; wc.height = 2048;
	const wx = wc.getContext("2d", { willReadFrequently: true })!;
	wx.drawImage(water.image as CanvasImageSource, 0, 0, 4096, 2048);
	const wd = wx.getImageData(0, 0, 4096, 2048).data;
	const wet = (d: THREE.Vector3) => {
		const x = Math.floor((Math.atan2(-d.z, d.x) / (2 * Math.PI) + 0.5) * 4096) % 4096, y = Math.min(2047, Math.floor((0.5 - Math.asin(d.y) / Math.PI) * 2048));
		return wd[(y * 4096 + x) * 4] > 110;
	};
	let seed = 11;
	const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
	const blocks: THREE.Matrix4[] = [];
	const at = new THREE.Vector3(), side = new THREE.Vector3(), front = new THREE.Vector3(), turn = new THREE.Quaternion();
	for (const t of towns) {
		const spread = 0.10 + t.rank * 0.055, want = 12 + t.rank * 34 + Math.min(40, t.places.length);
		side.crossVectors(new THREE.Vector3(0, 1, 0), t.pos).normalize();
		front.crossVectors(t.pos, side);
		const stand = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), t.pos);
		for (let i = 0; i < want; i++) {
			const r = Math.pow(rnd(), 0.75), a = rnd() * Math.PI * 2;
			// Snapped to a street grid
			const x = Math.round((Math.cos(a) * r * spread) / 0.026) * 0.026, y = Math.round((Math.sin(a) * r * spread) / 0.026) * 0.026;
			at.copy(t.pos).multiplyScalar(R).addScaledVector(side, x).addScaledVector(front, y).normalize();
			if (wet(at)) continue;
			const tall = (0.014 + (0.03 + t.rank * 0.05) * Math.pow(1 - r, 2) * (0.35 + rnd())) * 1.2;
			const wide = 0.012 + rnd() * 0.009;
			blocks.push(new THREE.Matrix4().compose(at.multiplyScalar(R + heightAt(at) - 0.01), turn.copy(stand), new THREE.Vector3(wide, tall + 0.01, 0.012 + rnd() * 0.009)));
		}
	}
	const blockGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
	blockGeo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(new Float32Array(blocks.length).map(rnd), 1));
	const city = new THREE.InstancedMesh(blockGeo, new THREE.ShaderMaterial({ vertexShader: cityVert, fragmentShader: cityFrag, uniforms: u }), blocks.length);
	blocks.forEach((b, i) => city.setMatrixAt(i, b));

	/* Home: a tall blue and red light over the town Neil lives in */
	const homeAt = towns.findIndex((t) => t.current);
	const homeMat = new THREE.ShaderMaterial({
		transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, uniforms: { uTime: u.uTime },
		vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
		fragmentShader: "uniform float uTime; varying vec2 vUv; void main() { float rise = 0.6 + 0.4 * sin(vUv.y * 40.0 - uTime * 4.0); gl_FragColor = vec4(mix(vec3(3.4, 0.25, 0.2), vec3(0.4, 1.3, 3.0), smoothstep(0.1, 0.7, vUv.y)) * pow(1.0 - vUv.y, 1.3) * rise * 0.8, 0.0); }",
	});
	const homeBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, 1, 20, 1, true).translate(0, 0.5, 0), homeMat);
	homeBeam.visible = homeAt >= 0;
	homeBeam.renderOrder = 2;

	/* Town markers: a soft ring on the ground under a thin beam. Gold until found. */
	const ringGeo = new THREE.RingGeometry(0.185, 0.21, 64).rotateX(-Math.PI / 2);
	const beamGeo = new THREE.CylinderGeometry(0.012, 0.022, 1, 8, 1, true).translate(0, 0.5, 0);
	ringGeo.setAttribute("aFade", new THREE.BufferAttribute(new Float32Array(ringGeo.attributes.position.count).fill(0.9), 1));
	const bp = beamGeo.attributes.position as THREE.BufferAttribute;
	beamGeo.setAttribute("aFade", new THREE.BufferAttribute(new Float32Array(bp.count).map((_, i) => (bp.getY(i) > 0.5 ? 0 : 0.75)), 1));
	const markMat = new THREE.ShaderMaterial({ vertexShader: markVert, fragmentShader: markFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor });
	const ringMesh = new THREE.InstancedMesh(ringGeo, markMat, towns.length), beamMesh = new THREE.InstancedMesh(beamGeo, markMat, towns.length);
	ringMesh.renderOrder = beamMesh.renderOrder = 2;
	const townHeight = towns.map((t) => heightAt(t.pos));
	const upright = towns.map((t) => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), t.pos));

	/* Light for the saucer: the same sun, sky above, ground below, and a sky to reflect */
	const sun = new THREE.DirectionalLight("#ffffff", 3), bounce = new THREE.HemisphereLight("#9ec4f0", "#5b5a4a", 0.7);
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

	const saucer = makeUfo();
	group.add(sky, land, city, homeBeam, cloudMesh, ringMesh, beamMesh, sun, sun.target, bounce);
	if (homeAt >= 0) { homeBeam.position.copy(towns[homeAt].pos).multiplyScalar(R + townHeight[homeAt]); homeBeam.quaternion.copy(upright[homeAt]); }
	for (const o of [sky, land, city, homeBeam, cloudMesh, ringMesh, beamMesh]) o.frustumCulled = false;
	sun.target.position.set(0, 0, 0);

	const UP = new THREE.Vector3(0, 1, 0);
	const overhead = new THREE.Vector3(), east = new THREE.Vector3(), slant = new THREE.Vector3(), tmp = new THREE.Vector3(), size = new THREE.Vector3(), m = new THREE.Matrix4();
	const gold = new THREE.Color(3.2, 1.9, 0.45), blue = new THREE.Color(0.6, 1.5, 2.6);
	let windowTimer = 0, last = 0;

	return {
		group, ufo: saucer.ufo, heightAt, env: env.texture, sunDir: u.uSunDir.value,
		townHeight,
		update(f: EarthFrame) {
			const dt = Math.min(0.1, Math.max(0, f.time - last));
			last = f.time;
			u.uTime.value = f.time;
			u.uSpace.value = f.space;
			u.uAirHeight.value = THREE.MathUtils.lerp(1.15, 0.36, f.space);

			/* The sun keeps its place in the local sky: mid-afternoon by day, just set by night */
			overhead.copy(f.pos).lerp(f.orbit, f.space).normalize();
			east.crossVectors(UP, overhead).normalize();
			slant.copy(east).multiplyScalar(-0.75).addScaledVector(tmp.crossVectors(overhead, east), THREE.MathUtils.clamp(-overhead.y * 4, -1, 1) * 0.65).normalize();
			const angle = THREE.MathUtils.lerp(THREE.MathUtils.lerp(0.95, 0.8, f.space), THREE.MathUtils.lerp(1.74, 2.15, f.space), f.night);
			u.uSunDir.value.copy(overhead).multiplyScalar(Math.cos(angle)).addScaledVector(slant, Math.sin(angle)).normalize();

			const wideAs = 1 + f.space * 7;
			homeBeam.scale.set(wideAs, 4 + f.space * 10, wideAs);
			city.visible = f.space < 0.4;
			// From under the clouds, only the far side of their shell is in view
			cloudMesh.material.side = f.camera.position.length() < 102.45 ? THREE.BackSide : THREE.FrontSide;

			/* Rings sit under the camera and reach just past the horizon */
			const c = f.camera.position, far = c.length();
			u.uCenter.value.copy(c).normalize();
			u.uEast.value.crossVectors(UP, u.uCenter.value).normalize();
			u.uNorth.value.crossVectors(u.uCenter.value, u.uEast.value);
			u.uReach.value = Math.acos(Math.min(1, R / far)) + 0.17;

			u.uPlane.value.copy(f.plane);
			u.uPlaneSize.value = f.planeScale;

			const day = THREE.MathUtils.smoothstep(f.pos.dot(u.uSunDir.value), -0.12, 0.25);
			sun.position.copy(u.uSunDir.value).multiplyScalar(50);
			sun.intensity = 1.55 * day;
			sun.color.setRGB(1, 0.95, 0.88);
			bounce.position.copy(f.pos);
			bounce.intensity = 0.08 + 0.3 * day;
			saucer.update(f.time);

			windowTimer -= dt;
			if (windowTimer <= 0) { windowTimer = 0.3; middle.move(f.pos); sharp.move(f.pos); }
			for (const s of [...middle.slots, ...sharp.slots]) if (s.x >= 0 && s.y < 1) s.y = Math.min(1, s.y + dt * 2);

			towns.forEach((t, i) => {
				const known = f.found.has(i), pulse = known ? 1 : 1 + 0.16 * Math.sin(f.time * 2.4 + i);
				const grow = (1 + t.rank * 0.18) * (1 + f.space * 3.2);
				tmp.copy(t.pos).multiplyScalar(R + townHeight[i] + 0.05);
				ringMesh.setMatrixAt(i, m.compose(tmp, upright[i], size.setScalar(grow * pulse * (known ? 0.8 : 1))));
				beamMesh.setMatrixAt(i, m.compose(tmp, upright[i], size.set(grow, known ? 0.0001 : (1.2 + t.rank * 0.25) * (1 + f.space), grow)));
				ringMesh.setColorAt(i, known ? blue : gold);
				beamMesh.setColorAt(i, known ? blue : gold);
			});
			for (const mesh of [ringMesh, beamMesh]) { mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor!.needsUpdate = true; }
		},
		dispose() {
			middle.dispose();
			sharp.dispose();
			for (const t of [base, height, water, night, clouds, u.uNoise.value]) t.dispose();
			env.dispose();
			ringMesh.dispose(); beamMesh.dispose(); city.dispose();
		},
	};
}

export type Earth = Awaited<ReturnType<typeof createEarth>>;
