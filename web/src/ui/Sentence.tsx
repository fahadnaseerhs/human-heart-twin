/** What is happening, in one sentence. The parent gives new words only when the state changes. */
export function Sentence({ text, detail }: { text: string; detail?: string }) {
  return (
    <div className="sentence" aria-live="polite">
      <p data-testid="sentence">{text}</p>
      {detail && <p className="detail">{detail}</p>}
    </div>
  );
}
