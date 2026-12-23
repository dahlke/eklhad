import * as THREE from "three";

const LAMPS = 16;

// A polished saucer about 1.3 units across, with a pilot under the glass
export function makeUfo() {
	const ufo = new THREE.Group(), spin = new THREE.Group();
	const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D = ufo) => { const mesh = new THREE.Mesh(geo, mat); parent.add(mesh); return mesh; };
	const lathe = (points: [number, number][]) => new THREE.LatheGeometry(new THREE.SplineCurve(points.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(36), 72);

	const metal = new THREE.MeshPhysicalMaterial({ color: "#e9edf0", roughness: 0.22, metalness: 0.82, clearcoat: 0.5, side: THREE.DoubleSide });
	const dark = new THREE.MeshStandardMaterial({ color: "#2a3138", roughness: 0.45, metalness: 0.7, side: THREE.DoubleSide });
	const skin = new THREE.MeshStandardMaterial({ color: "#7fcf5a", roughness: 0.55 });
	const eye = new THREE.MeshStandardMaterial({ color: "#050708", roughness: 0.08 });
	const glass = new THREE.MeshPhysicalMaterial({ color: "#bfe6ff", roughness: 0.04, transparent: true, opacity: 0.26, clearcoat: 1, depthWrite: false });

	add(lathe([[0.2, 0.125], [0.3, 0.1], [0.46, 0.055], [0.6, 0.018], [0.65, 0]]), metal);
	add(lathe([[0.65, 0], [0.6, -0.022], [0.46, -0.06], [0.3, -0.095], [0.2, -0.105]]), metal);
	add(new THREE.TorusGeometry(0.205, 0.014, 10, 56).rotateX(Math.PI / 2).translate(0, 0.128, 0), dark);
	add(new THREE.CircleGeometry(0.2, 40).rotateX(-Math.PI / 2).translate(0, 0.11, 0), dark);
	// Seams between the hull plates
	for (let i = 0; i < 12; i++) add(new THREE.BoxGeometry(0.3, 0.003, 0.004).rotateZ(-0.21).translate(0.43, 0.068, 0).rotateY((i / 12) * Math.PI * 2), dark);

	add(new THREE.SphereGeometry(0.075, 24, 18).scale(1, 1.12, 0.95).translate(0, 0.225, 0), skin);
	add(new THREE.CylinderGeometry(0.025, 0.055, 0.09, 16).translate(0, 0.14, 0), skin);
	for (const s of [-1, 1]) {
		add(new THREE.SphereGeometry(0.026, 14, 10).scale(1, 1.4, 0.6).rotateZ(s * 0.35).translate(s * 0.033, 0.23, -0.062), eye);
		add(new THREE.CylinderGeometry(0.004, 0.004, 0.06, 6).rotateZ(-s * 0.4).translate(s * 0.045, 0.325, 0), skin);
		add(new THREE.SphereGeometry(0.011, 10, 8).translate(s * 0.057, 0.354, 0), skin);
	}
	const dome = add(new THREE.SphereGeometry(0.2, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 1.32, 1).translate(0, 0.125, 0), glass);
	dome.renderOrder = 4;

	// Lamps around the rim, and the engine underneath
	const lamps = Array.from({ length: LAMPS }, (_, i) => {
		const a = (i / LAMPS) * Math.PI * 2;
		return add(new THREE.SphereGeometry(0.017, 10, 8).translate(Math.cos(a) * 0.585, -0.03, Math.sin(a) * 0.585), new THREE.MeshBasicMaterial(), spin).material as THREE.MeshBasicMaterial;
	});
	ufo.add(spin);
	const engine = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 2.4, 3.2), side: THREE.DoubleSide });
	add(new THREE.RingGeometry(0.1, 0.19, 48).rotateX(Math.PI / 2).translate(0, -0.107, 0), engine);
	add(new THREE.CircleGeometry(0.1, 32).rotateX(Math.PI / 2).translate(0, -0.106, 0), dark);

	const cool = new THREE.Color(0.5, 2.0, 3.2), warm = new THREE.Color(3.2, 1.7, 0.4);
	return {
		ufo,
		update(time: number) {
			spin.rotation.y = time * 0.5;
			lamps.forEach((mat, i) => mat.color.copy(i % 2 ? cool : warm).multiplyScalar(0.35 + 0.9 * Math.max(0, Math.sin(time * 3 - (i / LAMPS) * Math.PI * 4))));
		},
	};
}
