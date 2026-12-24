import React, { useEffect, useState } from "react";

/* Click a city's beam of light from up close and something happens. */

type Way = "fall" | "rise" | "cross" | "twinkle" | "fog";
const EGGS: Record<string, { way: Way; bits: string[]; count: number; line: string }> = {
	"Sacramento": { way: "rise", bits: ["🔔", "💜", "👑"], count: 36, line: "Light the beam!" },
	"San Francisco": { way: "fog", bits: [""], count: 9, line: "Karl the Fog says hello." },
	"Los Angeles": { way: "fall", bits: ["🎬", "⭐", "🌴"], count: 30, line: "Quiet on set!" },
	"Las Vegas": { way: "fall", bits: ["🎲", "🎰", "♠️", "♥️"], count: 40, line: "The house always wins." },
	"Seattle": { way: "fall", bits: ["💧", "💧", "💧", "☕"], count: 60, line: "Umbrellas are for tourists." },
	"Chicago": { way: "fall", bits: ["🌭"], count: 34, line: "No ketchup." },
	"New York": { way: "cross", bits: ["🍕🐀"], count: 1, line: "Pizza Rat!" },
	"New Orleans": { way: "fall", bits: ["🟣", "🟢", "🟡", "🎭"], count: 60, line: "Throw me something, mister!" },
	"Paris": { way: "twinkle", bits: ["✨"], count: 70, line: "It sparkles on the hour." },
	"Reykjavík": { way: "rise", bits: ["🌲"], count: 14, line: "Lost in an Icelandic forest? Stand up." },
	"Tokyo": { way: "cross", bits: ["🦖"], count: 1, line: "Not again." },
	"Rio de Janeiro": { way: "fall", bits: ["🎉", "🦜", "💛", "💚"], count: 44, line: "Carnival came early." },
};
const LASTS = 7000;

export function EasterEgg({ town, onDone }: { town: string; onDone: () => void }) {
	const egg = EGGS[town];
	const [bits] = useState(() => Array.from({ length: egg?.count ?? 0 }, (_, i) => ({
		face: egg.bits[i % egg.bits.length],
		style: {
			"--x": `${Math.random() * 100}%`, "--y": `${Math.random() * 85}%`, "--turn": `${Math.random() * 720 - 360}deg`,
			"--wait": `${Math.random() * 2.6}s`, "--size": `${18 + Math.random() * 22}px`,
		} as React.CSSProperties,
	})));
	useEffect(() => {
		const timer = window.setTimeout(onDone, LASTS);
		return () => window.clearTimeout(timer);
	}, []); // eslint-disable-line react-hooks/exhaustive-deps
	if (!egg) return null;
	return (
		<div className={`globe-egg is-${egg.way}`}>
			{bits.map((b, i) => <i key={i} style={b.style} aria-hidden="true">{b.face}</i>)}
			<p role="status">{egg.line}</p>
		</div>
	);
}
