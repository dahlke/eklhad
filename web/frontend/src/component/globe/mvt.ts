// Reads Mapbox Vector Tiles, the open format OpenStreetMap data is served in
export interface Feature {
	id: number;
	type: number; // 1 point, 2 line, 3 polygon
	props: Record<string, string | number | boolean>;
	rings: number[][]; // each a flat x, y, x, y list in tile units
}
export interface Layer { extent: number; features: Feature[] }

const text = new TextDecoder();

export function readTile(buf: Uint8Array): Record<string, Layer> {
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	let p = 0;
	const varint = () => {
		let out = 0, scale = 1, b;
		do { b = buf[p++]; out += (b & 127) * scale; scale *= 128; } while (b > 127);
		return out;
	};
	const zigzag = (n: number) => (n % 2 ? -(n + 1) / 2 : n / 2);
	// Calls back for each field up to `end`, then lands exactly there
	const fields = (end: number, on: (tag: number, end: number) => void) => {
		while (p < end) {
			const key = varint(), wire = key & 7;
			if (wire === 2) { const stop = varint() + p; on(key >> 3, stop); p = stop; }
			else if (wire === 0) { const at = p; varint(); const after = p; p = at; on(key >> 3, after); p = after; }
			else { const after = p + (wire === 1 ? 8 : 4); on(key >> 3, after); p = after; }
		}
	};
	const layers: Record<string, Layer> = {};
	fields(buf.length, (tag, layerEnd) => {
		if (tag !== 3) return;
		let name = "", extent = 4096;
		const keys: string[] = [], values: (string | number | boolean)[] = [], spans: [number, number][] = [];
		fields(layerEnd, (t, end) => {
			if (t === 1) name = text.decode(buf.subarray(p, end));
			else if (t === 2) spans.push([p, end]);
			else if (t === 3) keys.push(text.decode(buf.subarray(p, end)));
			else if (t === 4) fields(end, (kind, stop) => {
				values.push(kind === 1 ? text.decode(buf.subarray(p, stop)) : kind === 2 ? view.getFloat32(p, true) : kind === 3 ? view.getFloat64(p, true)
					: kind === 6 ? zigzag(varint()) : kind === 7 ? varint() > 0 : varint());
			});
			else if (t === 5) extent = varint();
		});
		const features = spans.map(([from, to]) => {
			const f: Feature = { id: 0, type: 0, props: {}, rings: [] };
			p = from;
			fields(to, (t, end) => {
				if (t === 1) f.id = varint();
				else if (t === 2) while (p < end) { const k = keys[varint()]; f.props[k] = values[varint()]; }
				else if (t === 3) f.type = varint();
				else if (t === 4) {
					let x = 0, y = 0, ring: number[] = [];
					while (p < end) {
						const cmd = varint();
						for (let n = cmd >> 3; n > 0; n--) {
							if ((cmd & 7) === 7) continue; // a polygon closes itself
							x += zigzag(varint()); y += zigzag(varint());
							if ((cmd & 7) === 1) f.rings.push(ring = []);
							ring.push(x, y);
						}
					}
				}
			});
			return f;
		});
		p = layerEnd;
		layers[name] = { extent, features };
	});
	return layers;
}

// Twice the signed area. Outer rings come out positive in tile space, holes negative.
export function area2(r: number[]) {
	let a = 0;
	for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
	return a;
}
