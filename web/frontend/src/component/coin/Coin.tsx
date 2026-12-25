import React, { useState } from "react";
import "./Coin.css";

// Neil on one side and the logo on the other. A tap tosses it.
export function Coin({ photo }: { photo?: string }) {
    const [flips, setFlips] = useState(0);
    return (
        <button
            type="button"
            className="coin mb-8 animate-fade-up"
            aria-label={flips % 2 ? "Logo side up. Flip the coin" : "Photo side up. Flip the coin"}
            title="Flip me"
            onClick={() => setFlips((n) => n + 1)}
        >
            {/* The key starts the toss over on every tap */}
            <span key={flips} className={flips ? "coin-toss is-tossed" : "coin-toss"}>
                <span className="coin-body" style={{ "--from": `${(flips - 1) * 180}deg`, "--to": `${flips * 180 + 720}deg`, transform: `rotateX(${flips * 180}deg)` } as React.CSSProperties}>
                    <img className="coin-side" alt="Neil Dahlke" src={photo} />
                    <img className="coin-side is-back" alt="" src="/static/badge.svg" />
                </span>
            </span>
        </button>
    );
}
