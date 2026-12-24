import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDarkMode, useLocations } from "../../contexts";
import tripRoutes from "../../config/tripRoutes.json";
import { buildTowns, buildTrips, type Town, type TripRoute } from "./planet";
import { beamFor } from "./beams";
import { standpoint, createGlobe, type GlobeEngine, type GlobeState } from "./engine";
import { EasterEgg, eggFor } from "./EasterEgg";
import type { Place } from "../particleCanvas/skylineWorker";
import "./Globe.css";

const STYLES = [["", "Classic"], ["surrealist", "Surrealist"]] as const;

// Surrealist has its own copy of each poster and badge
const styledUrl = (url: string, art: string) => (art ? url.replace(/\/(posters|badges)\/([^/]+)\.\w+$/, `/$1/styled/${art}/$2.jpg`) : url);
const isPoster = (url: string) => (url.includes("/posters/") ? "globe-poster" : undefined); // a photo beside its stamp
const toThumb = (url: string) => url.replace("/photos/", "/photos/thumbs/").replace("/posters/", "/posters/thumbs/");
const fallBackTo = (url: string) => (e: React.SyntheticEvent<HTMLImageElement>) => {
	if (e.currentTarget.src !== url) e.currentTarget.src = url;
};

// Found towns are kept by name, so they survive places being added
const SAVE_KEY = "globe-found";
const loadFound = (towns: Town[]) => {
	try {
		const names = new Set(JSON.parse(localStorage.getItem(SAVE_KEY) ?? "[]") as string[]);
		return new Set(towns.flatMap((t, i) => (names.has(`${t.name}|${t.region}`) ? [i] : [])));
	} catch { return new Set<number>(); }
};
const saveFound = (towns: Town[], found: Set<number>) => {
	try { localStorage.setItem(SAVE_KEY, JSON.stringify([...found].map((i) => `${towns[i].name}|${towns[i].region}`))); } catch { /* private browsing */ }
};

const IDLE: GlobeState = { near: null, target: null, planetView: false, touring: false, inCity: false, bearing: 0 };

// The style menu shows only when onArt is given; the home page has its own
function Globe({ art: pageArt, onArt, onPlace }: { art: string; onArt?: (art: string) => void; onPlace?: (place: Place | null) => void }) {
	const art = pageArt === "surrealist" ? pageArt : "";
	const { items } = useLocations();
	const { isDarkMode } = useDarkMode();
	const towns = useMemo(() => buildTowns(items ?? []), [items]);
	const root = useRef<HTMLDivElement>(null);
	const labels = useRef<HTMLDivElement>(null);
	const playButton = useRef<HTMLButtonElement>(null);
	const engine = useRef<GlobeEngine | null>(null);
	const look = useRef({ art, dark: isDarkMode });
	const [state, setState] = useState<GlobeState>(IDLE);
	const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
	const [found, setFound] = useState<Set<number>>(new Set());
	const [passport, setPassport] = useState(false);
	const [photo, setPhoto] = useState<string | null>(null);
	const [egg, setEgg] = useState<{ town: number; n: number } | null>(null);

	useEffect(() => {
		look.current = { art, dark: isDarkMode };
		engine.current?.setArt(art);
	}, [art]); // eslint-disable-line react-hooks/exhaustive-deps
	useEffect(() => {
		look.current.dark = isDarkMode;
		engine.current?.setDark(isDarkMode);
	}, [isDarkMode]);

	useEffect(() => {
		if (!towns.length || !root.current || !labels.current) return;
		let gone = false;
		const known = loadFound(towns);
		setFound(new Set(known));
		createGlobe(root.current, labels.current, {
			towns, trips: buildTrips(tripRoutes as TripRoute[], towns), found: known, ...look.current,
			onState: setState,
			playButton: playButton.current!,
			onEgg: (town) => setEgg({ town, n: performance.now() }),
			onFound: () => { saveFound(towns, known); setFound(new Set(known)); },
			badgeFor: (url) => styledUrl(url, look.current.art),
		}).then((made) => {
			if (gone) { made.dispose(); return; }
			engine.current = made;
			made.setArt(look.current.art);
			made.setDark(look.current.dark);
			setStatus("ready");
		}).catch((err) => { console.error("Globe failed to start:", err); if (!gone) setStatus("failed"); });
		return () => { gone = true; engine.current?.dispose(); engine.current = null; };
	}, [towns]);

	useEffect(() => {
		if (!photo && !passport) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			if (photo) setPhoto(null); else setPassport(false);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [photo, passport]);

	const flyTo = useCallback((i: number) => { setPassport(false); engine.current?.flyTo(i); }, []);
	// Drop focus after a click so the arrow keys go back to the map
	const press = (fn: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.blur(); fn(); };

	// Tell the page which town this is, once the view has settled on it
	const here = state.target ? state.target.town : state.near;
	useEffect(() => {
		if (!onPlace) return;
		const timer = window.setTimeout(() => onPlace(here !== null ? standpoint(towns[here]) : null), 400);
		return () => window.clearTimeout(timer);
	}, [here, towns, onPlace]);

	// Arriving somewhere with a surprise sets it off, once its streets are showing
	const arrived = state.target || !state.inCity ? null : state.near;
	useEffect(() => {
		if (arrived === null || !eggFor(towns[arrived].name)) return;
		const timer = window.setTimeout(() => setEgg({ town: arrived, n: performance.now() }), 700);
		return () => { window.clearTimeout(timer); setEgg(null); };
	}, [arrived, towns]);

	const face = arrived !== null ? eggFor(towns[arrived].name) : undefined;

	const near = state.near !== null ? towns[state.near] : null;
	const order = useMemo(() => towns.map((_, i) => i).sort((a, b) =>
		Number(found.has(b)) - Number(found.has(a)) || towns[b].rank - towns[a].rank || towns[a].name.localeCompare(towns[b].name)), [towns, found]);

	return (
		<div className="globe" data-look={art || "classic"}>
			<div ref={root} className="globe-canvas" />
			<div ref={labels} className="globe-labels" aria-hidden="true" />
			<button ref={playButton} type="button" className="globe-play" aria-label={`Play ${arrived !== null ? towns[arrived].name : "the city"}'s surprise`} hidden={!face}
				onClick={press(() => setEgg({ town: arrived!, n: performance.now() }))}>
				{face}
			</button>

			{status !== "ready" && (
				<p className="globe-status">{status === "loading" ? "Building the planet" : "This browser could not start the 3D view."}</p>
			)}

			{status === "ready" && <>
				{art === "surrealist" && <SoftClock />}
				{egg && <EasterEgg key={egg.n} town={towns[egg.town].name} onDone={() => setEgg(null)} />}
				<div className="globe-top" aria-live="polite">
					{state.target && state.target.town !== null && (
						<div className="globe-pill">{towns[state.target.town].name}<span>{state.target.km.toLocaleString()} km</span></div>
					)}
					{!state.target && !near && (
						<div className="globe-pill is-hint">
							<span className="for-mouse">Drag to move, scroll to zoom, right-drag to turn and tilt</span>
							<span className="for-touch">{state.planetView ? "Spin the globe, then tap a place" : "Drag to look around, pinch to zoom"}</span>
						</div>
					)}
				</div>

				{near && !state.target && <TownCard key={state.near} town={near} art={art} onPhoto={setPhoto} />}

				<div className="globe-tools" role="group" aria-label="View">
					<button type="button" aria-label="Zoom in" onClick={press(() => engine.current?.zoom(0.45))}>+</button>
					<button type="button" aria-label="Zoom out" onClick={press(() => engine.current?.zoom(2.2))}>−</button>
					<button type="button" aria-label="Tilt up" onClick={press(() => engine.current?.tilt(0.25))}><Tilt up /></button>
					<button type="button" aria-label="Tilt down" onClick={press(() => engine.current?.tilt(-0.25))}><Tilt /></button>
					<button type="button" aria-label="Face north" onClick={press(() => engine.current?.faceNorth())}>
						<svg viewBox="0 0 24 24" aria-hidden="true" style={{ transform: `rotate(${-state.bearing}deg)` }}><path d="M12 2 7.5 12h9z" fill="#cc0000" /><path d="M12 22 7.5 12h9z" fill="currentColor" /></svg>
					</button>
				</div>

				<p className="globe-credit">
					{state.inCity && <>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> · <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> · </>}
					Imagery NASA · Terrain <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noreferrer">Mapzen</a>
				</p>

				<nav className="globe-bar" aria-label="Globe controls">
					<button type="button" onClick={press(() => setPassport(true))}>Passport <b>{found.size}/{towns.length}</b></button>
					{!state.planetView && <button type="button" onClick={press(() => engine.current?.setPlanetView(true))}>Whole globe</button>}
					<button type="button" aria-pressed={state.touring} onClick={press(() => engine.current?.setTour(!state.touring))}>Tour</button>
					{onArt && <select aria-label="Style" value={art} onChange={(e) => { onArt(e.target.value); e.currentTarget.blur(); }}>
						{STYLES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
					</select>}
				</nav>
			</>}

			{passport && (
				<div className="globe-passport" role="dialog" aria-modal="true" aria-label="Passport">
					<header>
						<h2>Passport</h2>
						<p>{found.size} of {towns.length} found. Visit a ? to reveal its stamps.</p>
						<button type="button" autoFocus onClick={() => setPassport(false)} aria-label="Close passport">✕</button>
					</header>
					<ul>
						{order.map((i) => {
							const t = towns[i], known = found.has(i);
							return (
								<li key={i}>
									<button type="button" className={known ? "is-found" : ""} onClick={() => flyTo(i)}>
										<span className="globe-label-pin">
											{known && t.badge ? <img src={styledUrl(t.badge, art)} onError={fallBackTo(t.badge)} alt="" loading="lazy" /> : known ? "✓" : "?"}
										</span>
										<span>{t.name}<small>{t.region}</small></span>
									</button>
								</li>
							);
						})}
					</ul>
				</div>
			)}

			{photo && createPortal(
				<div className="globe-lightbox" role="dialog" aria-modal="true" aria-label="Stamp" data-look={art || "classic"} onClick={() => setPhoto(null)}>
					<div className={isPoster(photo)}>
						<img src={styledUrl(photo, art)} onError={fallBackTo(photo)} alt="" />
					</div>
					<button type="button" autoFocus aria-label="Close">✕</button>
				</div>,
				document.body,
			)}
		</div>
	);
}

// The clock that slides off the sky on the home page's Surrealist panel
const SoftClock = () => (
	<svg className="globe-clock" viewBox="-34 -24 68 88" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
		<path d="M-30 0C-30-26 30-26 30 0C30 22 14 20 10 44C6 56-4 50-6 26C-12 20-30 20-30 0M0 0L2-15M0 0L13 5" />
	</svg>
);

// The ground seen from above, or from nearer the horizon
const Tilt = ({ up = false }: { up?: boolean }) => (
	<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
		<path d={up ? "M8 11h8l5 7H3z" : "M5 5h14v14H5z"} />
	</svg>
);

// A mouse has no sideways wheel, so let it turn the photos with the plain one, or drag them.
// Touch screens and trackpads already scroll by themselves.
function dragToScroll(el: HTMLElement) {
	let from: { x: number; left: number } | null = null, moved = false;
	const onWheel = (e: WheelEvent) => {
		if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
		e.preventDefault();
		el.scrollLeft += e.deltaY * (e.deltaMode ? 30 : 1);
	};
	const onDown = (e: PointerEvent) => { if (e.pointerType === "mouse" && !e.button) { from = { x: e.clientX, left: el.scrollLeft }; moved = false; } };
	const onMove = (e: PointerEvent) => {
		if (!from) return;
		if (Math.abs(e.clientX - from.x) > 5) moved = true;
		if (moved) el.scrollLeft = from.left - (e.clientX - from.x);
	};
	const onUp = () => { from = null; };
	const onClick = (e: MouseEvent) => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }; // that was a drag, so open nothing
	el.addEventListener("wheel", onWheel, { passive: false });
	el.addEventListener("pointerdown", onDown);
	el.addEventListener("click", onClick, true);
	window.addEventListener("pointermove", onMove);
	window.addEventListener("pointerup", onUp);
	return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
}

function TownCard({ town, art, onPhoto }: { town: Town; art: string; onPhoto: (url: string) => void }) {
	const stamps = town.places.filter((p) => p.posterurl || p.photourl);
	const strip = useRef<HTMLDivElement>(null);
	useEffect(() => (strip.current ? dragToScroll(strip.current) : undefined), []);
	const others = town.places.length - 1, beam = beamFor(town);
	return (
		<section className="globe-card" aria-label={town.name}>
			<h2>{town.name}</h2>
			<p>
				{town.region}
				{others > 0 && ` · ${others} more ${others === 1 ? "place" : "places"} nearby`}
				{town.current && " · I live here"}
				{town.home && " · I grew up here"}
			</p>
			{beam && (
				<p className="globe-beam">
					{[...new Set(beam.colors)].map((c) => <i key={c} style={{ background: c }} />)}
					{beam.what}
				</p>
			)}
			{stamps.length > 0 && (
				<div className="globe-stamps" ref={strip}>
					{stamps.map((p) => {
						const full = (p.posterurl || p.photourl)!;
						return (
							<button key={p.id} type="button" className={isPoster(full)} onClick={(e) => { e.currentTarget.blur(); onPhoto(full); }} title={p.city}>
								<img src={toThumb(styledUrl(full, art))} onError={fallBackTo(toThumb(full))} alt={p.city ?? ""} loading="lazy" draggable={false} />
							</button>
						);
					})}
				</div>
			)}
		</section>
	);
}

export default Globe;
