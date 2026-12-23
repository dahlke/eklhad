import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDarkMode, useLocations } from "../../contexts";
import { DarkModeToggle } from "../darkModeToggle/DarkModeToggle";
import tripRoutes from "../../config/tripRoutes.json";
import { buildTowns, buildTrips, type Town, type TripRoute } from "./planet";
import { createGlobe, HEIGHTS, PACES, type GlobeEngine, type GlobeState } from "./engine";
import "./Globe.css";

const STYLES = [["", "Classic"], ["lowpoly", "Low-poly"], ["digital", "Digital"], ["impressionist", "Impressionist"], ["surrealist", "Surrealist"]] as const;

// Same rules as the Mapbox map: a style has its own copy of each poster, and the
// painted styles of each badge too
const styledUrl = (url: string, art: string) => {
	const has = url.includes("/badges/") ? ["impressionist", "surrealist"] : ["digital", "impressionist", "surrealist"];
	return has.includes(art) ? url.replace(/\/(posters|badges)\/([^/]+)\.\w+$/, `/$1/styled/${art}/$2.jpg`) : url;
};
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

const IDLE: GlobeState = { near: null, target: null, planetView: false, touring: true, pace: 2, height: 1 };

function Globe({ art, onArt }: { art: string; onArt: (art: string) => void }) {
	const { items } = useLocations();
	const { isDarkMode } = useDarkMode();
	const towns = useMemo(() => buildTowns(items ?? []), [items]);
	const root = useRef<HTMLDivElement>(null);
	const labels = useRef<HTMLDivElement>(null);
	const engine = useRef<GlobeEngine | null>(null);
	const look = useRef({ art, dark: isDarkMode });
	const [state, setState] = useState<GlobeState>(IDLE);
	const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
	const [found, setFound] = useState<Set<number>>(new Set());
	const [passport, setPassport] = useState(false);
	const [photo, setPhoto] = useState<string | null>(null);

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
			onFound: () => { saveFound(towns, known); setFound(new Set(known)); },
			badgeFor: (t) => t.badge && styledUrl(t.badge, look.current.art),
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
	// Drop focus after a click so the arrow keys go back to the saucer
	const press = (fn: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.blur(); fn(); };

	const near = state.near !== null ? towns[state.near] : null;
	const order = useMemo(() => towns.map((_, i) => i).sort((a, b) =>
		Number(found.has(b)) - Number(found.has(a)) || towns[b].rank - towns[a].rank || towns[a].name.localeCompare(towns[b].name)), [towns, found]);

	return (
		<div className="globe" data-look={art || "classic"}>
			<div ref={root} className="globe-canvas" />
			<div ref={labels} className="globe-labels" aria-hidden="true" />
			<DarkModeToggle />

			{status !== "ready" && (
				<p className="globe-status">{status === "loading" ? "Building the planet" : "This browser could not start the 3D view."}</p>
			)}

			{status === "ready" && <>
				<div className="globe-top" aria-live="polite">
					{state.target && !state.planetView && (
						<div className="globe-pill">
							{state.target.town !== null ? towns[state.target.town].name : "Open skies"}
							<span>{state.target.km.toLocaleString()} km</span>
						</div>
					)}
					{!state.target && !near && !state.planetView && (
						<div className="globe-pill is-hint">
							<span className="for-mouse">Left and right to steer, up and down for speed, space to stop, click to fly there</span>
							<span className="for-touch">Drag to steer, tap to fly there</span>
						</div>
					)}
					{state.planetView && <div className="globe-pill is-hint"><span>Spin the planet and pick somewhere to go</span></div>}
				</div>

				{near && !state.planetView && <TownCard key={state.near} town={near} art={art} onPhoto={setPhoto} />}

				{!state.planetView && (
					<div className="globe-dials">
						<Dial name="Speed" steps={PACES} at={state.pace} up="Faster" down="Slower" onSet={(to) => engine.current?.setPace(to)} />
						<Dial name="Height" steps={HEIGHTS} at={state.height} up="Higher" down="Lower" onSet={(to) => engine.current?.setHeight(to)} />
					</div>
				)}

				<nav className="globe-bar" aria-label="Globe controls">
					<button type="button" onClick={press(() => setPassport(true))}>Passport <b>{found.size}/{towns.length}</b></button>
					<button type="button" aria-pressed={state.planetView} onClick={press(() => engine.current?.setPlanetView(!state.planetView))}>Planet</button>
					<button type="button" aria-pressed={state.touring} onClick={press(() => engine.current?.setTour(!state.touring))}>Tour</button>
					<select aria-label="Style" value={art} onChange={(e) => { onArt(e.target.value); e.currentTarget.blur(); }}>
						{STYLES.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
					</select>
				</nav>
			</>}

			{passport && (
				<div className="globe-passport" role="dialog" aria-modal="true" aria-label="Passport">
					<header>
						<h2>Passport</h2>
						<p>{found.size} of {towns.length} found. Fly over a ? to reveal its stamps.</p>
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
				<div className="globe-lightbox" role="dialog" aria-modal="true" aria-label="Stamp" onClick={() => setPhoto(null)}>
					<img src={styledUrl(photo, art)} onError={fallBackTo(photo)} alt="" />
					<button type="button" autoFocus aria-label="Close">✕</button>
				</div>,
				document.body,
			)}
		</div>
	);
}

function Dial({ name, steps, at, up, down, onSet }: { name: string; steps: readonly (readonly [string, ...number[]])[]; at: number; up: string; down: string; onSet: (to: number) => void }) {
	const step = (by: number) => (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.blur(); onSet(at + by); };
	return (
		<div className="globe-dial" role="group" aria-label={name}>
			<button type="button" aria-label={up} disabled={at === steps.length - 1} onClick={step(1)}>+</button>
			<p>{name}<b aria-live="polite">{steps[at][0]}</b></p>
			<button type="button" aria-label={down} disabled={at === 0} onClick={step(-1)}>−</button>
		</div>
	);
}

function TownCard({ town, art, onPhoto }: { town: Town; art: string; onPhoto: (url: string) => void }) {
	const stamps = town.places.filter((p) => p.posterurl || p.photourl);
	const others = town.places.length - 1;
	return (
		<section className="globe-card" aria-label={town.name}>
			<h2>{town.name}</h2>
			<p>
				{town.region}
				{others > 0 && ` · ${others} more ${others === 1 ? "place" : "places"} nearby`}
				{town.current && " · I live here"}
				{town.home && " · I grew up here"}
			</p>
			{stamps.length > 0 && (
				<div className="globe-stamps">
					{stamps.map((p) => {
						const full = (p.posterurl || p.photourl)!;
						return (
							<button key={p.id} type="button" onClick={(e) => { e.currentTarget.blur(); onPhoto(full); }} title={p.city}>
								<img src={toThumb(styledUrl(full, art))} onError={fallBackTo(toThumb(full))} alt={p.city ?? ""} loading="lazy" />
							</button>
						);
					})}
				</div>
			)}
		</section>
	);
}

export default Globe;
