export function TypeLine({ text, muted = false }: { text: string; muted?: boolean }) {
  return (
    <span className={`type-line${muted ? " type-line-muted" : ""}`}>
      <span aria-hidden="true">{Array.from(text).map((character, index) => (
        <span className="type-char" key={`${index}-${character}`}>
          {character === " " ? "\u00a0" : character}
        </span>
      ))}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
