// One shader draws the land, sea, towns, trees and plane. Light is worked out per
// facet from screen derivatives, which is what gives everything its folded-paper look.

// STICK makes a point follow the ground when a style stretches or wobbles it
const stick = /* glsl */ `
	uniform float uStretch, uWobble, uTime;
	vec3 stick(vec3 w) {
		float r = length(w);
		vec3 up = w / r;
		r = ${"100.0"} + (r - 100.0) * uStretch;
		r += sin(dot(up, vec3(23.0, 31.0, 27.0)) + uTime * 0.7) * uWobble;
		return up * r;
	}
`;

export const worldVert = /* glsl */ `
	attribute vec3 aColor, aBary;
	varying vec3 vColor, vBary, vWorld;
	varying vec2 vUv;
	${stick}
	void main() {
		vColor = aColor;
		vBary = aBary;
		vUv = uv;
		vec4 p = vec4(position, 1.0);
		#ifdef USE_INSTANCING
			p = instanceMatrix * p;
		#endif
		#ifdef USE_INSTANCING_COLOR
			vColor *= instanceColor;
		#endif
		vec3 w = (modelMatrix * p).xyz;
		#ifdef WATER
			w *= 1.0 + (sin(w.x * 1.3 + uTime) + sin(w.y * 1.7 + uTime * 1.3) + sin(w.z * 1.5 - uTime)) * 0.0004;
		#endif
		#ifdef STICK
			w = stick(w);
		#endif
		vWorld = w;
		gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
	}
`;

export const worldFrag = /* glsl */ `
	uniform vec3 uSunDir, uSun, uAmbient, uHaze;
	uniform float uWire, uNight;
	varying vec3 vColor, vBary, vWorld;
	varying vec2 vUv;
	void main() {
		vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
		vec3 toCam = cameraPosition - vWorld;
		float dist = length(toCam);
		vec3 v = toCam / dist;
		vec3 col = vColor * (uAmbient + uSun * max(dot(n, uSunDir), 0.0));
		#ifdef WATER
			col += uSun * pow(max(dot(reflect(-uSunDir, n), v), 0.0), 60.0) * 0.45;
		#endif
		#ifdef BUILDING
			vec2 cell = fract(vUv * vec2(2.0, 4.0));
			float window = step(0.3, cell.x) * step(cell.x, 0.7) * step(0.3, cell.y) * step(cell.y, 0.7);
			col = mix(col, vec3(1.0, 0.72, 0.3), window * uNight * 0.9 * (1.0 - uWire));
			vec2 q = min(vUv, 1.0 - vUv);
			float edge = 1.0 - smoothstep(0.04, 0.1, min(q.x, q.y));
			col = mix(col, vColor * (0.12 + edge * 1.1), uWire);
		#endif
		#ifdef FACETS
			vec3 fw = fwidth(vBary);
			vec3 e = smoothstep(fw * 0.5, fw * 1.6, vBary);
			float line = 1.0 - min(min(e.x, e.y), e.z);
			col = mix(col, vColor * (0.05 + line * 0.85), uWire);
		#endif
		// Haze toward the horizon
		float rim = 1.0 - max(dot(normalize(vWorld), v), 0.0);
		col = mix(col, uHaze, pow(rim, 3.0) * smoothstep(14.0, 75.0, dist) * 0.92);
		gl_FragColor = vec4(col, 1.0);
		#include <colorspace_fragment>
	}
`;

export const skyVert = /* glsl */ `
	varying vec3 vDir;
	void main() {
		vDir = position;
		gl_Position = projectionMatrix * viewMatrix * vec4(cameraPosition + position * 900.0, 1.0);
	}
`;

// Color by angle above the planet's edge, so it is a sky up close and a halo from space
export const skyFrag = /* glsl */ `
	uniform vec3 uHaze, uZenith;
	uniform float uSpace;
	varying vec3 vDir;
	void main() {
		float d = length(cameraPosition);
		float up = asin(clamp(dot(normalize(vDir), cameraPosition / d), -1.0, 1.0));
		float e = max(0.0, up + acos(min(1.0, 100.0 / d)));
		vec3 air = mix(uHaze, uZenith, 1.0 - exp(-e * 3.2));
		vec3 space = vec3(0.004, 0.006, 0.018) + mix(uHaze, uZenith, 0.55) * exp(-e * 38.0) * 0.9;
		gl_FragColor = vec4(mix(air, space, uSpace), 1.0);
		#include <colorspace_fragment>
	}
`;

export const routeVert = /* glsl */ `
	attribute float aAlong;
	attribute vec2 aEnds;
	uniform float uFocus;
	varying float vAlong, vFocus;
	varying vec3 vWorld;
	${stick}
	void main() {
		vAlong = aAlong;
		vFocus = step(min(abs(aEnds.x - uFocus), abs(aEnds.y - uFocus)), 0.5);
		vWorld = stick(position);
		gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
	}
`;

export const routeFrag = /* glsl */ `
	uniform vec3 uColor;
	uniform float uTime, uOpacity;
	varying float vAlong, vFocus;
	void main() {
		float alpha = max(uOpacity, vFocus * 0.85);
		if (alpha < 0.02) discard;
		if (fract(vAlong * 0.7 - uTime * 0.6) > 0.5) discard;
		gl_FragColor = vec4(uColor, alpha);
		#include <colorspace_fragment>
	}
`;

export const paintVert = /* glsl */ `
	varying vec2 vUv;
	void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// Kuwahara filter: each pixel takes the average of its calmest neighboring quadrant,
// which turns the frame into flat dabs with clean edges, like brush strokes.
export const paintFrag = /* glsl */ `
	uniform sampler2D uFrame;
	uniform vec2 uPixel;
	varying vec2 vUv;
	void main() {
		// Nudge each sample along a slow swirl, so edges wander the way a brush does
		vec2 g = gl_FragCoord.xy;
		vec2 swirl = vec2(sin(g.y * 0.085 + sin(g.x * 0.05) * 2.0), cos(g.x * 0.075 + sin(g.y * 0.06) * 2.0));
		vec2 at = vUv + swirl * uPixel * 3.0;
		vec3 best = vec3(0.0);
		float calm = 1e9;
		for (int k = 0; k < 4; k++) {
			vec2 s = vec2(k == 0 || k == 2 ? -1.0 : 1.0, k < 2 ? -1.0 : 1.0);
			vec3 m = vec3(0.0), sq = vec3(0.0);
			for (int i = 0; i < 4; i++) for (int j = 0; j < 4; j++) {
				vec3 c = texture2D(uFrame, at + s * vec2(float(i), float(j)) * uPixel * 2.2).rgb;
				m += c; sq += c * c;
			}
			m /= 16.0;
			vec3 var = abs(sq / 16.0 - m * m);
			float t = var.r + var.g + var.b;
			if (t < calm) { calm = t; best = m; }
		}
		// Streaks that follow the swirl, warmer and cooler by turns
		float stroke = sin(dot(g, vec2(0.32, 0.55)) + swirl.x * 3.0) * sin(dot(g, vec2(-0.07, 0.045)) + swirl.y * 2.0);
		gl_FragColor = vec4(best * (1.0 + stroke * vec3(0.10, 0.06, -0.05)), 1.0);
		#include <colorspace_fragment>
	}
`;
