import { useState } from "react";
import { Btn } from "../motion/kit";

/** This page's own address: whoever opens it takes the free seat. */
export function Invite() {
  const [done, setDone] = useState(false);
  const url = location.href;
  return (
    <div className="friend">
      <input aria-label="Link for your friend" readOnly value={url} onFocus={(e) => e.target.select()} />
      <Btn className="btn4 hot" onClick={() => void navigator.clipboard.writeText(url).then(() => setDone(true))}>{done ? "Copied" : "Copy link"}</Btn>
    </div>
  );
}
