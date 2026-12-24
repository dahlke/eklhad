// Downloads map tiles, for use in workers: OpenStreetMap by way of OpenFreeMap, and Mapzen terrain
import { readTile, type Layer } from "./mvt";

let source: Promise<string> | null = null;
const template = () => source ??= fetch("https://tiles.openfreemap.org/planet").then((r) => r.json()).then((j) => j.tiles[0] as string).catch((e) => { source = null; throw e; });
export const mapTile = (z: number, x: number, y: number): Promise<Record<string, Layer>> =>
	template().then((t) => fetch(t.replace("{z}", `${z}`).replace("{x}", `${x}`).replace("{y}", `${y}`)))
		.then(async (res) => (res.ok ? readTile(new Uint8Array(await res.arrayBuffer())) : {}));

// Heights in meters, 256 to a side
const cache = new Map<string, Promise<Float32Array>>();
export function terrain(z: number, x: number, y: number) {
	const key = `${z}/${x}/${y}`;
	let t = cache.get(key);
	if (!t) {
		t = (async () => {
			const blob = await (await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${key}.png`)).blob();
			const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
			const ctx = new OffscreenCanvas(256, 256).getContext("2d", { willReadFrequently: true })!;
			ctx.drawImage(bmp, 0, 0);
			bmp.close();
			const d = ctx.getImageData(0, 0, 256, 256).data, out = new Float32Array(65536);
			for (let i = 0; i < out.length; i++) out[i] = Math.max(0, d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768);
			return out;
		})().catch(() => new Float32Array(65536)); // flat ground beats no city
		cache.set(key, t);
		if (cache.size > 24) cache.delete(cache.keys().next().value!);
	}
	return t;
}
