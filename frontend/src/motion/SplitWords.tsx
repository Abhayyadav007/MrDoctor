import type { CSSProperties } from "react";

/**
 * Renders text as masked words so headings can slide up word by word.
 * Output is deterministic (same on server and client) and fully readable
 * without JS: the hidden state only applies under `html.js-motion`.
 */
export function SplitWords({ text, delay = 0 }: { text: string; delay?: number }) {
  const words = text.split(" ");
  return (
    <>
      {words.map((word, index) => (
        <span key={`${word}-${index}`}>
          <span className="sw" style={{ "--i": index + delay } as CSSProperties}>
            <span className="sw-i">{word}</span>
          </span>
          {index < words.length - 1 ? " " : null}
        </span>
      ))}
    </>
  );
}

/** Inline style helper for stagger indices. */
export const stagger = (index: number) => ({ "--i": index }) as CSSProperties;
