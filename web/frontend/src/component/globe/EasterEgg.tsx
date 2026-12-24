import React, { useEffect, useState } from "react";

/* Something happens when you arrive in these places, and again from the button on the town's
   card or a click on the city's beam. One line per place: how it moves, with what, and what it says.
   "cross" sends one big thing walking through, "rise" with a single face sends up one big thing. */

type Way = "fall" | "rise" | "cross" | "twinkle" | "fog";
const EGGS: Record<string, [Way, string[], string]> = {
	// United States and Canada
	"San Francisco": ["fog", ["🌁"], "Karl the Fog says hello."],
	"Sacramento": ["rise", ["🔔", "💜", "👑"], "Light the beam!"],
	"Los Angeles": ["fall", ["🎬", "⭐", "🌴"], "Quiet on set!"],
	"San Diego": ["fall", ["🌮"], "Fish tacos. Always."],
	"Las Vegas": ["fall", ["🎰", "🎲", "♠️", "♥️"], "The house always wins."],
	"Seattle": ["fall", ["☕", "💧", "💧", "💧"], "Umbrellas are for tourists."],
	"Chicago": ["fall", ["🌭"], "No ketchup."],
	"New York": ["cross", ["🍕🐀"], "Pizza Rat!"],
	"New Orleans": ["fall", ["🎭", "🟣", "🟢", "🟡"], "Throw me something, mister!"],
	"Boston": ["cross", ["🦞"], "Wicked good lobstah."],
	"Washington": ["fall", ["🌸"], "Peak bloom."],
	"Philadelphia": ["cross", ["🥊"], "Yo, Adrian!"],
	"Miami": ["cross", ["🦩"], "Fashionably late."],
	"Austin": ["rise", ["🦇", "🦇", "🎸"], "The bats are out."],
	"Atlanta": ["fall", ["🍑"], "Turn left on Peachtree. No, the other one."],
	"Detroit": ["cross", ["🚗"], "Built here."],
	"Nashville": ["fall", ["🎸", "🎵", "🤠"], "Somebody's singing about a truck."],
	"Milwaukee": ["fall", ["🧀", "🍺"], "Squeaky means fresh."],
	"Minneapolis": ["fall", ["💜", "💧", "💜"], "Purple rain."],
	"Louisville": ["cross", ["🏇"], "And they're off!"],
	"Kansas City": ["fall", ["🍖"], "Burnt ends for everyone."],
	"Cleveland": ["fall", ["🎸", "⚡"], "Cleveland rocks!"],
	"Cape Canaveral": ["rise", ["🚀"], "3, 2, 1, liftoff!"],
	"Dyersville": ["fall", ["🌽", "⚾"], "Is this heaven? No, it's Iowa."],
	"Yosemite National Park": ["cross", ["🐻"], "Lock up your snacks."],
	"Joshua Tree": ["cross", ["🛸"], "Did you see that?"],
	"Mount Shasta": ["cross", ["🛸"], "They live inside the mountain."],
	"Avenue of the Giants": ["cross", ["🦶"], "Bigfoot was here."],
	"Haleakala": ["rise", ["🌞"], "Worth the 3 a.m. alarm."],
	"Arches National Park": ["cross", ["🦎"], "Don't climb on the arch."],
	"Grand Canyon National Park": ["cross", ["🫏"], "Down is optional. Up is mandatory."],
	"Toronto": ["cross", ["🦝"], "He's here for the green bin."],
	"Vancouver": ["cross", ["🐋"], "There she blows!"],
	// Latin America
	"Havana": ["cross", ["🚙"], "1957 called."],
	"Rio de Janeiro": ["fall", ["🦜", "🎉", "💛", "💚"], "Carnival came early."],
	"Buenos Aires": ["cross", ["💃🕺"], "It takes two."],
	"Cusco": ["cross", ["🦙"], "Don't make eye contact."],
	// Europe
	"London": ["cross", ["🚌🚌🚌"], "None for an hour, then three."],
	"Edinburgh": ["cross", ["🦄"], "Scotland's national animal. Really."],
	"Dublin": ["fall", ["☘️", "🍺"], "Sláinte!"],
	"Paris": ["twinkle", ["✨"], "It sparkles on the hour."],
	"Amsterdam": ["cross", ["🚲"], "You're in the bike lane."],
	"Copenhagen": ["cross", ["🧜‍♀️"], "She's smaller than you'd think."],
	"Munich": ["rise", ["🍺", "🥨"], "Prost!"],
	"Madrid": ["fall", ["⚽"], "Goooooool!"],
	"Barcelona": ["cross", ["🦎"], "Gaudí's lizard got out."],
	"Lisbon": ["cross", ["🚋"], "Hold on, it's steep."],
	"Rome": ["cross", ["🛵"], "Ciao!"],
	"Florence": ["fall", ["🎨", "🖼️"], "Everyone here paints."],
	"Venice": ["cross", ["🛶"], "Mind the tide."],
	"Athens": ["cross", ["🦉"], "Athena is watching."],
	"Santorini": ["cross", ["🫏"], "The original elevator."],
	"Dubrovnik": ["cross", ["🐉"], "Winter is coming."],
	"Zermatt": ["cross", ["⛷️"], "Fresh powder!"],
	"Reykjavík": ["rise", ["🌲"], "Lost in an Icelandic forest? Stand up."],
	"Jökulsárlón": ["cross", ["🧊"], "Iceberg, right ahead!"],
	"Saint Petersburg": ["cross", ["🩰"], "Swan Lake, again."],
	"Istanbul": ["cross", ["🐈"], "The cats run this city."],
	// Africa and Asia
	"Marrakech": ["cross", ["🐪"], "Good price, my friend."],
	"Agra": ["cross", ["🦚"], "Dressed for the occasion."],
	"Jaipur": ["cross", ["🐘"], "Make way."],
	"Delhi": ["cross", ["🛺"], "Horn OK please."],
	"Mumbai": ["fall", ["🎬", "💃", "🎶"], "Cue the dance number."],
	"Kathmandu": ["cross", ["👣"], "Yeti?"],
	"Bangkok": ["cross", ["🛺"], "Hold on tight."],
	"Beijing": ["cross", ["🐉"], "Good luck is on its way."],
	"Shanghai": ["fall", ["🥟"], "Careful, there's soup inside."],
	"Seoul": ["fall", ["🎤", "🫰", "💖"], "Encore!"],
	"Taipei": ["fall", ["🧋"], "Half sugar, less ice."],
	"Kyoto": ["cross", ["🦊"], "The shrine foxes are out."],
	"Tokyo": ["cross", ["🦖"], "Not again."],
	// Oceania
	"Sydney": ["cross", ["🦘"], "G'day!"],
	"Auckland": ["fall", ["🥝"], "The fruit, not the bird."],
	"Queenstown": ["cross", ["🐑"], "Outnumbered five to one."],
};
const COUNT: Record<Way, number> = { fall: 24, rise: 20, cross: 1, twinkle: 24, fog: 9 };
const LASTS = 9000;

// Emoji can be several characters long
const split = (s: string) => s.match(/\p{Extended_Pictographic}\uFE0F?(\u200D\p{Extended_Pictographic}\uFE0F?)*/gu) ?? [s];
// The face on a town's replay button, if anything happens there
export const eggFor = (town: string): string | undefined => EGGS[town] && split(EGGS[town][1][0]).pop();

export function EasterEgg({ town, onDone }: { town: string; onDone: () => void }) {
	const [way, faces, line] = EGGS[town];
	const big = way === "cross" || (way === "rise" && faces.length === 1);
	const [bits] = useState(() => Array.from({ length: big ? 1 : COUNT[way] }, (_, i) => ({
		face: way === "fog" ? "" : faces[i % faces.length],
		style: {
			"--x": `${Math.random() * 100}%`, "--y": `${Math.random() * 85}%`, "--turn": `${Math.random() * 720 - 360}deg`,
			"--wait": `${way === "fog" ? 0 : Math.random() * 4.5}s`, ...(!big && { "--size": `${16 + Math.random() * 14}px` }),
		} as React.CSSProperties,
	})));
	useEffect(() => {
		const timer = window.setTimeout(onDone, LASTS);
		return () => window.clearTimeout(timer);
	}, []); // eslint-disable-line react-hooks/exhaustive-deps
	return (
		<div className={`globe-egg is-${way}${big ? " is-big" : ""}`} style={{ "--faces": split(faces[0]).length } as React.CSSProperties}>
			{bits.map((b, i) => <i key={i} style={b.style} aria-hidden="true"><span>{b.face}</span></i>)}
			<p role="status">{line}</p>
		</div>
	);
}
