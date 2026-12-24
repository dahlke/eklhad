// The planet as a paper model: real land, water and hills in the page's own colors.
// Distances are globe units: 100 is the planet's radius.

const common = /* glsl */ `
	precision highp float;
	uniform vec3 uSunDir;
	uniform float uTime, uSpace, uRelief, uSway, uNightly;
	uniform sampler2D uHeight;
	const float R = 100.0;
	const float PI = 3.14159265;
	vec2 toUv(vec3 d) { return vec2(atan(-d.z, d.x) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5); }
	float heightAt(vec2 uv) { float h = textureLod(uHeight, uv, 0.0).r; return h * h * uRelief; }
`;

export const landVert = /* glsl */ `
	${common}
	uniform vec3 uCenter, uEast, uNorth;
	uniform float uReach;
	attribute vec2 aPolar;
	varying vec3 vWorld;
	void main() {
		float a = uReach * pow(aPolar.x, 1.7);
		vec3 d = normalize(uCenter * cos(a) + (uEast * cos(aPolar.y) + uNorth * sin(aPolar.y)) * sin(a));
		vWorld = d * (R + heightAt(toUv(d)));
		gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
	}
`;

export const landFrag = /* glsl */ `
	${common}
	uniform sampler2D uBase, uDetail, uClose, uWaterMap, uNight;
	uniform vec2 uSlots[16], uCloseSlots[16];
	uniform vec3 uPaper, uRim, uLand, uWood, uRock, uSnow, uWater, uInk, uLight;
	varying vec3 vWorld;
	// Color from a tile window where it has loaded, with how much of it is in use
	vec4 tiled(sampler2D tex, vec2 slots[16], vec2 grid, vec2 uv, vec2 dx, vec2 dy, vec3 under) {
		vec2 t = vec2(uv.x, 1.0 - uv.y) * grid, id = floor(t);
		vec2 slot = slots[int(mod(id.x, 4.0) + 4.0 * mod(id.y, 4.0))];
		if (abs(slot.x - (id.x + id.y * grid.x)) > 0.5) return vec4(under, 0.0);
		return vec4(mix(under, textureGrad(tex, t / 4.0, dx * grid / 4.0, dy * grid / 4.0).rgb, slot.y), slot.y);
	}
	// Rows of dots like the home page's terrain, a set distance apart on the ground
	float dotRows(float lat, float lng, float gap, float pixel) {
		float row = lat * R / gap;
		row += uSway * 1.6 * sin(lng * R * cos(lat) / gap * 0.16 + sin(row * 0.05) * 3.0 + uTime * 0.25);
		float at = floor(row), across = lng * R * cos(at * gap / R) / gap + mod(at, 2.0) * 0.5;
		float d = length(vec2(fract(across), fract(row)) - 0.5) * gap;
		return 1.0 - smoothstep(gap * 0.10, gap * 0.10 + pixel * 1.3, d);
	}
	void main() {
		vec3 up = normalize(vWorld);
		vec2 uv = toUv(up);
		vec2 dx = dFdx(uv), dy = dFdy(uv);
		dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5); // no seam at the date line
		vec3 toCam = cameraPosition - vWorld;
		float dist = length(toCam);
		vec3 v = toCam / dist;

		/* What is here: the whole-planet image, then the sharper tile when it has arrived */
		vec3 img = textureGrad(uBase, uv, dx, dy).rgb;
		img = tiled(uDetail, uSlots, vec2(16.0, 8.0), uv, dx, dy, img).rgb;
		vec4 best = tiled(uClose, uCloseSlots, vec2(64.0, 32.0), uv, dx, dy, img);
		img = best.rgb;
		float wet = textureGrad(uWaterMap, uv, dx, dy).r;
		float water = smoothstep(0.35, 0.65, wet);
		// The water map is coarse, so near a shore let the sharp imagery's blue decide
		float shore = smoothstep(0.02, 0.2, wet) * (1.0 - smoothstep(0.9, 1.0, wet)) * best.a;
		float blue = smoothstep(1.05, 1.5, img.b / (max(img.r, img.g * 0.85) + 0.002));
		// Shallow bays look dark green from space, so dark counts too where the map agrees
		float murky = smoothstep(0.034, 0.022, dot(img, vec3(0.333))) * smoothstep(0.46, 0.55, wet);
		water = mix(water, max(blue, murky), shore);

		/* Shape of the ground, from the elevation map */
		vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), up)), north = cross(up, east);
		vec2 e = vec2(1.2 / 4096.0, 1.2 / 2048.0);
		float cosLat = max(0.08, length(up.xz));
		float sx = (heightAt(uv + vec2(e.x, 0.0)) - heightAt(uv - vec2(e.x, 0.0))) / (2.0 * e.x * 2.0 * PI * R * cosLat);
		float sy = (heightAt(uv + vec2(0.0, e.y)) - heightAt(uv - vec2(0.0, e.y))) / (2.0 * e.y * PI * R);
		float steep = smoothstep(0.08, 0.6, length(vec2(sx, sy)));
		vec3 n = normalize(up - (east * sx + north * sy) * 1.25);

		/* Paint it. The photo only says which paint, and adds a little grain */
		float lum = dot(img, vec3(0.3, 0.6, 0.1));
		float forest = smoothstep(0.95, 1.4, img.g / (img.r + 0.004)) * smoothstep(0.34, 0.08, img.g);
		vec3 land = mix(uLand, uWood, forest);
		land = mix(land, uRock, steep * 0.7);
		land *= mix(1.0, clamp(pow(max(lum, 0.0) / 0.10, 0.28), 0.72, 1.2), 0.45);
		land = mix(land, uSnow, smoothstep(0.42, 0.7, min(img.r, img.b)));
		// Level ground keeps its paint exactly; slopes go lighter or darker
		float mu = dot(up, uSunDir);
		land *= clamp(1.0 + (dot(n, uSunDir) - mu) * 1.15, 0.5, 1.3);
		vec3 col = mix(land, uWater, water);

		/* Dots, at whichever spacing suits the distance, fading from one to the next */
		float facing = dot(up, v), pixel = dist * 0.0012;
		float level = log2(1.0 / (dist * 0.0115)), low = floor(level), lat = asin(up.y), lng = atan(-up.z, up.x);
		float dots = mix(dotRows(lat, lng, exp2(-low), pixel), dotRows(lat, lng, exp2(-low - 1.0), pixel), smoothstep(0.3, 0.7, level - low));
		col = mix(col, uInk, dots * mix(0.34 + steep * 0.3, 0.15, water) * smoothstep(0.08, 0.4, facing));

		/* City lights after dark */
		col = mix(col, uLight, clamp(pow(textureGrad(uNight, uv, dx, dy).r, 1.2) * 1.3, 0.0, 0.9) * uNightly);

		/* From space, round it off; from the ground, fade to paper at the horizon */
		col *= mix(1.0, 0.80 + 0.24 * smoothstep(-0.2, 0.9, mu), uSpace);
		col = mix(col, uRim, pow(1.0 - max(facing, 0.0), 3.0) * 0.6 * uSpace);
		float horizon = sqrt(max(dot(cameraPosition, cameraPosition) - R * R, 0.01));
		col = mix(col, uPaper, smoothstep(0.25, 1.05, dist / horizon) * (1.0 - uSpace));
		gl_FragColor = vec4(col, 1.0);
	}
`;

export const airVert = /* glsl */ `
	varying vec3 vDir;
	
	void main() {
		vDir = position;
		gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position * 900.0, 1.0);
		gl_Position.z = gl_Position.w * 0.999999; // behind everything, so only open sky is shaded
		
	}
`;

// The page's background, with a sky up close and a soft ring of air from space
export const airFrag = /* glsl */ `
	uniform vec3 uPaper, uSkyTop, uSpaceTop, uRim;
	uniform float uSpace;
	uniform vec2 uSize;
	varying vec3 vDir;
	void main() {
		float d = length(cameraPosition);
		float e = max(0.0, asin(clamp(dot(normalize(vDir), cameraPosition / d), -1.0, 1.0)) + acos(min(1.0, 100.0 / d)));
		vec3 sky = mix(uPaper, uSkyTop, 1.0 - exp(-e * 2.4));
		vec3 space = mix(mix(uPaper, uSpaceTop, smoothstep(0.1, 1.0, gl_FragCoord.y / uSize.y)), uRim, exp(-e * 24.0) * 0.6);
		gl_FragColor = vec4(mix(sky, space, uSpace), 1.0);
	}
`;

// Lays the city over the globe. A little noise hides banding in the sky.
export const blendFrag = /* glsl */ `
	uniform sampler2D uFrame, uCity;
	uniform float uCityMix;
	varying vec2 vUv;
	void main() {
		vec4 city = texture2D(uCity, vUv) * uCityMix;
		gl_FragColor = vec4(clamp(texture2D(uFrame, vUv).rgb * (1.0 - city.a) + city.rgb, 0.0, 1.0), 1.0);
		#include <colorspace_fragment>
		gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
	}
`;
export const blendVert = /* glsl */ `
	varying vec2 vUv;
	void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export const markVert = /* glsl */ `
	attribute float aFade;
	varying float vFade;
	varying vec3 vColor;
	void main() {
		vFade = aFade;
		vColor = instanceColor;
		gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.0);
	}
`;
export const markFrag = /* glsl */ `
	varying float vFade;
	varying vec3 vColor;
	void main() { gl_FragColor = vec4(vColor, vFade); }
`;

export const routeVert = /* glsl */ `
	attribute float aAlong;
	varying float vAlong;
	void main() {
		vAlong = aAlong;
		gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
	}
`;
export const routeFrag = /* glsl */ `
	uniform vec3 uFound;
	uniform float uTime, uSpace;
	varying float vAlong;
	void main() {
		if (uSpace < 0.02 || fract(vAlong * 0.7 - uTime * 0.6) > 0.5) discard;
		gl_FragColor = vec4(uFound, uSpace * 0.45);
	}
`;
