// The realistic look. Distances are globe units: 100 is the planet's radius.

const common = /* glsl */ `
	precision highp float;
	precision highp sampler3D;
	uniform vec3 uSunDir;
	uniform float uTime, uSpace, uAirHeight, uRelief;
	uniform sampler2D uHeight, uClouds;
	uniform sampler3D uNoise;
	const float R = 100.0;
	const float PI = 3.14159265;

	vec2 toUv(vec3 d) { return vec2(atan(-d.z, d.x) / (2.0 * PI) + 0.5, asin(clamp(d.y, -1.0, 1.0)) / PI + 0.5); }
	float heightAt(vec2 uv) { float h = textureLod(uHeight, uv, 0.0).r; return h * h * uRelief; }
	vec2 hitSphere(vec3 o, vec3 d, float r) {
		float b = dot(o, d), c = dot(o, o) - r * r, q = b * b - c;
		if (q < 0.0) return vec2(1e9, -1e9);
		q = sqrt(q);
		return vec2(-b - q, -b + q);
	}
`;

// Single scattering. The way out to the sun uses Chapman's approximation, so there is no
// inner loop. The air is thicker than life up close, so that the plane has a blue sky over
// it, and thins to a fine blue line as the camera pulls back.
const air = /* glsl */ `
	const vec3 RAYLEIGH = vec3(0.046, 0.108, 0.265);
	const float MIE = 0.012;
	const vec3 OZONE = vec3(0.018, 0.052, 0.002); // keeps dusk from turning green
	float chapman(float x, float mu) {
		float c = sqrt(1.5708 * x);
		if (mu >= 0.0) return c / ((c - 1.0) * mu + 1.0);
		float s = sqrt(max(0.0, 1.0 - mu * mu));
		return min(1e4, 2.0 * c * exp(min(x - x * s, 12.0)) * sqrt(max(s, 0.05)) - c / ((c - 1.0) * -mu + 1.0));
	}
	vec3 sunThrough(vec3 p) {
		float r = length(p), mu = dot(p, uSunDir) / r;
		float depth = exp(-max(r - R, 0.0) / uAirHeight) * chapman(r / uAirHeight, mu);
		return exp(-min((RAYLEIGH + MIE + OZONE) * depth, vec3(60.0)));
	}
	vec3 scatter(vec3 o, vec3 d, float far, int steps, out vec3 through) {
		vec2 t = hitSphere(o, d, R + uAirHeight * 6.0);
		float a = max(t.x, 0.0), b = min(t.y, far);
		through = vec3(1.0);
		if (b <= a) return vec3(0.0);
		float ds = (b - a) / float(steps), mu = dot(d, uSunDir);
		vec3 sum = vec3(0.0), sumMie = vec3(0.0), depth = vec3(0.0);
		for (int i = 0; i < steps; i++) {
			vec3 p = o + d * (a + ds * (float(i) + 0.5));
			float dens = exp(-max(length(p) - R, 0.0) / uAirHeight) / uAirHeight * ds;
			vec3 step = (RAYLEIGH + MIE) * dens;
			vec3 lit = sunThrough(p) * exp(-(depth + step * 0.5)) * dens;
			sum += lit; sumMie += lit;
			depth += step;
		}
		through = exp(-depth);
		float g = 0.76;
		float mie = 0.1194 * (1.0 - g * g) * (1.0 + mu * mu) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
		// The constant stands in for light scattered more than once
		return (sum * RAYLEIGH * (0.0597 * (1.0 + mu * mu) + 0.045) + sumMie * MIE * (mie + 0.02)) * 13.0;
	}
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
	${air}
	uniform sampler2D uBase, uDetail, uClose, uWater, uNight;
	uniform vec2 uSlots[16], uCloseSlots[16];
	uniform vec3 uPlane;
	uniform float uPlaneSize;
	varying vec3 vWorld;
	// Color from a tile window where it has loaded, with how much of it is in use
	vec4 tiled(sampler2D tex, vec2 slots[16], vec2 grid, vec2 uv, vec2 dx, vec2 dy, vec3 under) {
		vec2 t = vec2(uv.x, 1.0 - uv.y) * grid, id = floor(t);
		vec2 slot = slots[int(mod(id.x, 4.0) + 4.0 * mod(id.y, 4.0))];
		if (abs(slot.x - (id.x + id.y * grid.x)) > 0.5) return vec4(under, 0.0);
		vec2 gx = dx * grid / 4.0, gy = dy * grid / 4.0;
		vec3 sharp = textureGrad(tex, t / 4.0, gx, gy).rgb;
		vec3 soft = textureGrad(tex, t / 4.0, gx + vec2(0.0011, 0.0), gy + vec2(0.0, 0.0011)).rgb;
		// Sharpen brightness only, or coastlines pick up colored fringes
		float was = dot(sharp, vec3(0.3, 0.6, 0.1)), blur = dot(soft, vec3(0.3, 0.6, 0.1));
		return vec4(mix(under, sharp * clamp(1.0 + (was - blur) / max(blur, 0.02) * 0.6, 0.7, 1.35), slot.y), slot.y);
	}
	// Detail finer than the imagery: ridges and gullies on bare ground, tree crowns in forest
	float relief(vec3 p, float forest) {
		float a = textureLod(uNoise, p * 1.7, 0.0).r, b = texture(uNoise, p * 6.1).g, c = texture(uNoise, p * 23.0).g;
		return mix((1.0 - abs(a * 2.0 - 1.0)) * 0.070 + b * 0.016 + c * 0.0022, a * 0.030 + b * 0.010 + c * 0.009, forest);
	}
	void main() {
		vec3 up = normalize(vWorld);
		vec2 uv = toUv(up);
		vec2 dx = dFdx(uv), dy = dFdy(uv);
		dx.x -= floor(dx.x + 0.5); dy.x -= floor(dy.x + 0.5); // no seam at the date line
		vec3 toCam = cameraPosition - vWorld;
		float dist = length(toCam);
		vec3 v = toCam / dist;
		float close = (1.0 - smoothstep(6.0, 40.0, dist)) * (1.0 - uSpace);

		/* Color: the whole-planet image, then the sharper tile when it has arrived */
		vec3 img = textureGrad(uBase, uv, dx, dy).rgb;
		img = tiled(uDetail, uSlots, vec2(16.0, 8.0), uv, dx, dy, img).rgb;
		vec4 best = tiled(uClose, uCloseSlots, vec2(64.0, 32.0), uv, dx, dy, img);
		img = best.rgb;

		vec3 grain = texture(uNoise, vWorld * 0.9).rgb - 0.5;
		vec3 fine = texture(uNoise, vWorld * 4.3).rgb - 0.5;
		float wet = textureGrad(uWater, uv, dx, dy).r;
		float water = smoothstep(0.35, 0.65, wet);
		// The water map is coarse, so near a shore let the sharp imagery's blue decide
		float shore = smoothstep(0.02, 0.2, wet) * (1.0 - smoothstep(0.9, 1.0, wet)) * best.a;
		float blue = smoothstep(1.05, 1.5, img.b / (max(img.r, img.g * 0.85) + 0.002));
		// Shallow bays look dark green from space, so dark counts too where the map agrees
		float murky = smoothstep(0.034, 0.022, dot(img, vec3(0.333))) * smoothstep(0.46, 0.55, wet);
		water = mix(water, max(blue, murky), shore);
		float dry = 1.0 - water;

		/* Shape of the ground, from the elevation map */
		vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), up));
		vec3 north = cross(up, east);
		vec2 e = vec2(1.2 / 4096.0, 1.2 / 2048.0);
		float cosLat = max(0.08, length(up.xz));
		float sx = (heightAt(uv + vec2(e.x, 0.0)) - heightAt(uv - vec2(e.x, 0.0))) / (2.0 * e.x * 2.0 * PI * R * cosLat);
		float sy = (heightAt(uv + vec2(0.0, e.y)) - heightAt(uv - vec2(0.0, e.y))) / (2.0 * e.y * PI * R);
		float steep = smoothstep(0.10, 0.55, length(vec2(sx, sy)));
		float forest = smoothstep(1.0, 1.35, img.g / (img.r + 0.004)) * smoothstep(0.30, 0.12, img.g);
		float snow = smoothstep(0.32, 0.6, min(img.r, img.b));
		float near = (1.0 - smoothstep(3.0, 16.0, dist)) * (1.0 - uSpace) * dry;
		float bumps = 0.0;
		vec3 tilt = vec3(0.0);
		if (near > 0.01) {
			float s = max(0.004, dist * 0.0022);
			bumps = relief(vWorld, forest);
			tilt = (east * (relief(vWorld + east * s, forest) - bumps) + north * (relief(vWorld + north * s, forest) - bumps)) / s * near * (0.28 + steep * 0.9) * (1.0 - snow * 0.6);
		}
		vec3 n = normalize(up - (east * sx + north * sy) * dry * 1.25 - tilt + (grain * 0.22 + fine * 0.14) * dry * close * (1.0 - near));

		float mu = dot(up, uSunDir);
		vec3 sun = sunThrough(vWorld);
		// The last light is dim and warm, not red
		sun = mix(sun, vec3(dot(sun, vec3(0.4, 0.4, 0.2))), 0.4) * smoothstep(-0.02, 0.16, mu);
		float day = smoothstep(-0.12, 0.2, mu);
		vec3 skyLight = vec3(0.16, 0.24, 0.40) * day + vec3(0.012, 0.017, 0.032);

		/* Cloud shadows, and the plane's own */
		float reach = 1.8 / max(mu, 0.25);
		float cover = texture(uClouds, toUv(normalize(vWorld + uSunDir * reach))).r;
		float shade = 1.0 - 0.62 * smoothstep(0.3, 0.8, cover + (texture(uNoise, vWorld * 0.16).r - 0.5) * 0.5);
		vec3 rel = vWorld - uPlane;
		rel -= uSunDir * dot(rel, uSunDir);
		shade *= 1.0 - 0.45 * (1.0 - smoothstep(0.5, 0.72, length(rel) / uPlaneSize)) * (1.0 - uSpace);

		/* Land */
		vec3 albedo = pow(max(img, 0.0), vec3(0.92)) * 1.05 * (1.0 + (grain.r * 0.4 + fine.g * 0.3) * close * dry);
		if (near > 0.01) {
			float crowns = texture(uNoise, vWorld * 23.0).g, patches = texture(uNoise, vWorld * 3.3).r;
			albedo = mix(albedo, albedo * mix(0.45, 1.75, crowns) * mix(vec3(1.0), vec3(0.85, 1.12, 0.75), patches), forest * near);
			vec3 rock = mix(albedo * vec3(0.72, 0.68, 0.66), vec3(0.16, 0.14, 0.125), 0.35) * mix(0.7, 1.35, crowns);
			albedo = mix(albedo, rock, steep * (1.0 - forest * 0.6) * (1.0 - snow) * near);
			// Dry ground picks up streaks along its gullies
			albedo *= 1.0 + (bumps * 16.0 - 0.75) * (1.0 - forest) * near * (0.25 + 0.4 * steep);
		}
		// Slopes facing away still get light from the sky and the ground around them
		float lit = dot(n, uSunDir);
		vec3 col = albedo * (sun * mix(max(lit, 0.0), max(lit * 0.6 + 0.4, 0.0), 0.3) * shade * 2.6 + skyLight * (1.5 + 0.5 * dot(n, up)));

		/* Water: dark, with a sky reflection that grows toward the horizon and a sun glint */
		if (water > 0.001) {
			vec3 w1 = texture(uNoise, vWorld * 1.7 + up.yzx * uTime * 0.02).rgb - 0.5;
			vec3 w2 = texture(uNoise, vWorld * 5.9 - up.zxy * uTime * 0.05).rgb - 0.5;
			vec3 wn = normalize(up + (w1 * 0.09 + w2 * 0.09) * close + (w1 * 0.05) * (1.0 - close));
			float nv = max(dot(wn, v), 0.02);
			float fresnel = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
			vec3 tone = mix(vec3(0.012, 0.058, 0.105), img, smoothstep(0.8, 1.5, img.b / (img.g + 0.002)));
			vec3 deep = tone * 0.42 + vec3(0.002, 0.010, 0.022);
			vec3 h = normalize(uSunDir + v);
			float rough = mix(mix(0.10, 0.17, 1.0 - close), 0.36, uSpace), a2 = rough * rough * rough * rough;
			float nh = max(dot(wn, h), 0.0), den = nh * nh * (a2 - 1.0) + 1.0;
			float glint = min(a2 / (PI * den * den) * 0.02, mix(6.0, 0.55, uSpace));
			vec3 sea = deep * (sun * max(mu, 0.0) * shade * 2.6 + skyLight) + skyLight * fresnel * 1.6 + sun * glint * shade * step(0.0, mu);
			col = mix(col, sea, water);
		}

		/* City lights after dark */
		float lights = textureGrad(uNight, uv, dx, dy).r;
		float grid = mix(1.0, smoothstep(0.42, 0.75, texture(uNoise, vWorld * 3.1).g) * mix(1.6, 2.6 * smoothstep(0.35, 0.7, texture(uNoise, vWorld * 19.0).g), near) + 0.12, close);
		col += vec3(1.0, 0.62, 0.28) * pow(lights, 1.35) * grid * 2.6 * (1.0 - smoothstep(-0.16, 0.06, mu));

		vec3 through;
		vec3 haze = scatter(cameraPosition, -v, dist, 5, through);
		// The imagery is already corrected for haze seen from above, so only long, low views get it in full
		float veil = mix(0.16, 1.0, smoothstep(0.12, 0.85, 1.0 - through.g));
		gl_FragColor = vec4(col * mix(vec3(1.0), through, veil) + haze * veil, 1.0);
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

export const airFrag = /* glsl */ `
	${common}
	${air}
	varying vec3 vDir;
	void main() {
		vec3 d = normalize(vDir), through;
		vec3 col = scatter(cameraPosition, d, 1e6, 12, through);
		float s = dot(d, uSunDir);
		col += through * (smoothstep(0.99985, 0.99993, s) * 60.0 + pow(max(s, 0.0), 900.0) * 1.2);
		gl_FragColor = vec4(col, 1.0);
	}
`;

export const cloudVert = /* glsl */ `
	varying vec3 vWorld;
	void main() {
		vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
		gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
	}
`;

// Clouds are a real volume: a march through a thin shell whose density is the weather
// map carved by 3D noise.
export const cloudFrag = /* glsl */ `
	${common}
	${air}
	const float LOW = 101.45, HIGH = 102.35;
	varying vec3 vWorld;
	float density(vec3 p, bool detail) {
		float r = length(p), a = (r - LOW) / (HIGH - LOW);
		if (a < 0.0 || a > 1.0) return 0.0;
		float cover = textureLod(uClouds, toUv(p / r), 0.0).r;
		if (cover < 0.04) return 0.0;
		vec3 q = p + vec3(uTime * 0.012, 0.0, uTime * 0.008);
		float n = textureLod(uNoise, q * 0.17, 0.0).r;
		float shape = smoothstep(0.0, 0.18, a) * (1.0 - smoothstep(0.35 + cover * 0.4, 1.0, a));
		float d = (cover * 1.25 + mix(n, 0.55, uSpace * 0.55) * 1.2 - 1.26) * shape;
		if (detail && d > 0.0) d -= (textureLod(uNoise, q * 0.71, 0.0).g * 0.34 + textureLod(uNoise, q * 2.3, 0.0).g * 0.14 * (1.0 - uSpace)) * (1.0 - d);
		// From orbit the noise is smaller than a pixel, so lean on the weather map
		d = mix(d, smoothstep(0.28, 1.15, cover) * shape * 0.32, uSpace * 0.85);
		return max(d, 0.0);
	}
	void main() {
		vec3 d = normalize(vWorld - cameraPosition);
		vec2 outer = hitSphere(cameraPosition, d, HIGH), inner = hitSphere(cameraPosition, d, LOW);
		float a = max(outer.x, 0.0), b = outer.y;
		if (inner.x > 0.0 && inner.x < 1e8) b = min(b, inner.x);
		float eye = length(cameraPosition);
		if (eye < LOW) a = inner.y; // underneath, looking up
		// Fade out while passing through, since the layer can't be drawn from inside
		float passing = smoothstep(0.0, 0.3, max(LOW - eye, eye - HIGH));
		if (b <= a || passing <= 0.0) discard;
		float ds = min(b - a, 9.0) / float(STEPS);
		float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
		float through = 1.0, seen = 0.0, seenAt = 0.0;
		vec3 light = vec3(0.0);
		float mu = dot(d, uSunDir);
		float forward = mix(0.8, 2.6, pow(max(mu, 0.0), 6.0));
		vec3 sunHere = sunThrough(cameraPosition + d * (a + ds * float(STEPS) * 0.4)) * 1.55 * forward;
		for (int i = 0; i < STEPS; i++) {
			float t = a + ds * (float(i) + jitter);
			vec3 p = cameraPosition + d * t;
			float den = density(p, true);
			if (den <= 0.0) continue;
			float toSun = density(p + uSunDir * 0.12, false) * 0.16 + density(p + uSunDir * 0.36, false) * 0.34;
			float up = dot(p, uSunDir) / length(p);
			float high = clamp((length(p) - LOW) / (HIGH - LOW), 0.0, 1.0);
			vec3 sun = sunHere * smoothstep(-0.13, 0.04, up) * (exp(-toSun * 9.0) * 0.75 + exp(-toSun * 2.2) * 0.25);
			vec3 sky = vec3(0.17, 0.24, 0.36) * (0.45 + 0.75 * high) * smoothstep(-0.14, 0.22, up) + vec3(0.006, 0.008, 0.014);
			float absorb = 1.0 - exp(-den * ds * 13.0);
			light += (sun + sky) * absorb * through;
			seenAt += t * absorb * through; seen += absorb * through;
			through *= 1.0 - absorb;
			if (through < 0.02) break;
		}
		if (seen < 0.004) discard;
		vec3 clear;
		vec3 haze = scatter(cameraPosition, d, seenAt / seen, 3, clear);
		float veil = mix(0.16, 1.0, smoothstep(0.12, 0.85, 1.0 - clear.g));
		gl_FragColor = vec4(light * mix(vec3(1.0), clear, veil) + haze * veil * seen, seen) * passing;
	}
`;

// Exposure, bloom from the frame's own mip levels, and a film curve
export const filmFrag = /* glsl */ `
	uniform sampler2D uFrame;
	uniform float uExposure;
	varying vec2 vUv;
	vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
	void main() {
		vec3 c = texture2D(uFrame, vUv).rgb;
		vec3 glow = textureLod(uFrame, vUv, 3.0).rgb + textureLod(uFrame, vUv, 4.0).rgb + textureLod(uFrame, vUv, 5.0).rgb;
		c = mix(c, glow / 3.0, 0.07);
		vec2 q = vUv - 0.5;
		c *= uExposure * (1.0 - dot(q, q) * 0.45);
		c = aces(c);
		c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.14);
		c = mix(c, c * c * (3.0 - 2.0 * c), 0.28);
		gl_FragColor = vec4(c, 1.0);
		#include <colorspace_fragment>
		// A little noise after the curve, against banding in the sky
		gl_FragColor.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
	}
`;

// City blocks: lit by the same sun, with windows that come on after dark
export const cityVert = /* glsl */ `
	${common}
	attribute float aSeed;
	varying vec3 vWorld, vNormal, vBox, vSize;
	varying float vSeed;
	void main() {
		vSeed = aSeed;
		vBox = position;
		vSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
		vNormal = normalize(mat3(instanceMatrix) * (normal / vSize));
		vWorld = (instanceMatrix * vec4(position, 1.0)).xyz;
		gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
	}
`;
export const cityFrag = /* glsl */ `
	${common}
	${air}
	varying vec3 vWorld, vNormal, vBox, vSize;
	varying float vSeed;
	float hash(vec3 p) { return fract(sin(dot(p, vec3(12.99, 78.23, 37.72))) * 43758.5453); }
	void main() {
		vec3 up = normalize(vWorld), n = normalize(vNormal);
		float mu = dot(up, uSunDir), wall = 1.0 - step(0.5, abs(dot(n, up)));
		vec3 paint = mix(mix(vec3(0.42, 0.40, 0.37), vec3(0.30, 0.17, 0.12), step(0.72, vSeed)), vec3(0.16, 0.22, 0.28), step(vSeed, 0.35));
		// Windows, fading to their average before they get too small to draw
		float along = abs(vBox.x) > abs(vBox.z) ? vBox.z * vSize.z : vBox.x * vSize.x;
		vec2 g = vec2(along, vBox.y * vSize.y) / vec2(0.0065, 0.0085);
		float tiny = smoothstep(0.35, 0.9, max(fwidth(g.x), fwidth(g.y)));
		vec2 f = abs(fract(g) - 0.5);
		float pane = mix(step(max(f.x, f.y), 0.32), 0.4, tiny) * wall;
		float on = mix(step(0.45, hash(vec3(floor(g), floor(vSeed * 97.0) + dot(sign(n), vec3(1.0, 3.0, 7.0))))), 0.5, tiny);
		vec3 sun = sunThrough(vWorld);
		float day = smoothstep(-0.12, 0.2, mu);
		vec3 sky = vec3(0.16, 0.24, 0.40) * day + vec3(0.007, 0.010, 0.020);
		vec3 col = mix(paint, vec3(0.05, 0.07, 0.10), pane * 0.8) * (sun * max(dot(n, uSunDir), 0.0) * 2.9 + sky * (0.75 + 0.5 * vBox.y));
		vec3 v = normalize(cameraPosition - vWorld);
		col += pane * day * (sky * 0.5 + sun * pow(max(dot(reflect(-v, n), uSunDir), 0.0), 60.0) * 3.0);
		col += vec3(1.0, 0.70, 0.36) * pane * on * 1.5 * (1.0 - smoothstep(-0.16, 0.04, mu));
		vec3 through;
		vec3 haze = scatter(cameraPosition, -v, length(cameraPosition - vWorld), 3, through);
		float veil = mix(0.16, 1.0, smoothstep(0.12, 0.85, 1.0 - through.g));
		gl_FragColor = vec4(col * mix(vec3(1.0), through, veil) + haze * veil, 1.0);
	}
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
	void main() { gl_FragColor = vec4(vColor * vFade, vFade); }
`;
