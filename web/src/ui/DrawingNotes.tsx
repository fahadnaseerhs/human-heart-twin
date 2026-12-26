// "How this is drawn": what in the picture is a drawing choice and not a result.
export function DrawingNotes({ notes }: { notes: readonly string[] }) {
  if (!notes.length) return null;
  return (
    <details className="drawing-notes">
      <summary>How this is drawn</summary>
      <ul>{notes.map((note) => <li key={note}>{note}</li>)}</ul>
    </details>
  );
}
