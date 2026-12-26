// How every number on the page is made, what is assumed, what is borrowed and who to credit.
import type { ReactNode } from "react";
import type { ExerciseTable, HealthyModel } from "../../data/types";
import { ASSUMPTIONS, RISE_S } from "../../sim/assumptions";
import type { Panel } from "../../sim/session";
import { SCAN_BPM } from "./Scan";

interface SignalError {
  people: number;
  mean_abs_error: number;
  averaged_curve_error: number;
  beats_averaged_curve: boolean;
  /** `people` is a text such as "under 10" for a small group, and then there is no error. */
  by_group: Record<string, { people: number | string; mean_abs_error: number | null }>;
}
type Errors = Record<"bpm" | "breaths_min", SignalError>;

const SIGNALS = [
  { key: "bpm", name: "Pulse", unit: "beats a minute" },
  { key: "breaths_min", name: "Breathing", unit: "breaths a minute" },
] as const;

const record = (v: unknown) =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** A group is a count and an error, or "under 10" (say) and no error. */
function isGroup(v: unknown) {
  const g = record(v);
  if (!g) return false;
  return typeof g.people === "number"
    ? typeof g.mean_abs_error === "number"
    : typeof g.people === "string" && g.mean_abs_error === null;
}

/** Null when the file has no such part; "damaged" when it has one that is not complete. */
function errorsOf(part: unknown): Errors | "damaged" | null {
  if (part === undefined || part === null) return null;
  const complete = SIGNALS.every(({ key }) => {
    const s = record(record(part)?.[key]);
    const groups = record(s?.by_group);
    return (
      s !== null &&
      ["people", "mean_abs_error", "averaged_curve_error"].every((k) => typeof s[k] === "number") &&
      typeof s.beats_averaged_curve === "boolean" &&
      groups !== null &&
      Object.values(groups).every(isGroup)
    );
  });
  return complete ? (part as Errors) : "damaged";
}

/** The grouped errors in healthy.json. */
export function healthyErrors(model: object) {
  const given = (model as Record<string, unknown>).errors;
  const errors = record(given);
  if (!errors) {
    const all = given === undefined || given === null ? null : ("damaged" as const);
    return { validation: all, test: all };
  }
  return { validation: errorsOf(errors.validation), test: errorsOf(errors.test) };
}

function ErrorTable({ validation, test: unseen }: ReturnType<typeof healthyErrors>) {
  if (validation === "damaged")
    return <p>The error figures in the healthy model's file are damaged, so none are shown.</p>;
  if (!validation) return <p>The error figures of the healthy model are not in its file.</p>;
  const test = unseen === "damaged" ? null : unseen;
  const missing = unseen === "damaged" ? "damaged in the file" : "not run yet";
  const { female, "over 45": older } = validation.bpm.by_group;
  const total = validation.bpm.people;
  return (
    <>
      <table data-testid="healthy-errors">
        <caption>Healthy model error: average miss per person, smaller is better</caption>
        <thead>
          <tr>
            <th scope="col">Measured on</th>
            {SIGNALS.map((s) => (
              <th scope="col" key={s.key}>
                {s.name}, {s.unit}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">People used to choose the model</th>
            {SIGNALS.map((s) => (
              <td key={s.key}>{validation[s.key].mean_abs_error}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">Unseen people (never used to build or choose it)</th>
            {SIGNALS.map((s) => (
              <td key={s.key}>{test ? test[s.key].mean_abs_error : missing}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">A simple averaged curve, same people as the first row</th>
            {SIGNALS.map((s) => (
              <td key={s.key}>{validation[s.key].averaged_curve_error}</td>
            ))}
          </tr>
          {test && (
            <tr>
              <th scope="row">A simple averaged curve, unseen people</th>
              {SIGNALS.map((s) => (
                <td key={s.key}>{test[s.key].averaged_curve_error}</td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
      {unseen === "damaged" && <p>The unseen-people score in the file is damaged and is not shown.</p>}
      {/* A verdict for each group, so a good result in one never hides a poor result in the other. */}
      {[
        { errors: validation, who: "the people used to choose the model" },
        { errors: test, who: "unseen people" },
      ].map(
        ({ errors, who }) =>
          errors &&
          SIGNALS.map((s) => (
            <p key={`${who} ${s.key}`}>
              {s.name}, on {who}:{" "}
              {errors[s.key].beats_averaged_curve
                ? "clearly better than the simple averaged curve."
                : "no better than the simple averaged curve, beyond chance."}
            </p>
          )),
      )}
      {!(female && older) && <p>The figures for women and for people over 45 are not in the file.</p>}
      {female && older && (
        <p>
          Women and people over 45 are few in that data: of {total} people used to choose the model, women were{" "}
          {female.people} of {total} and people over 45 were {older.people} of {total}. Read the healthy line with more
          care for them.
          {female.mean_abs_error !== null && ` Pulse error for women: ${female.mean_abs_error}.`}
          {older.mean_abs_error !== null && ` Pulse error over 45: ${older.mean_abs_error}.`}
        </p>
      )}
    </>
  );
}

function PeakCompare({ table, peak }: { table: ExerciseTable; peak: Panel["peak"] | null }) {
  const top = Math.round(Math.max(...table.rows.map((r) => r.bpm)));
  if (!peak) return <p data-testid="peak-compare">Simulated top pulse: {top}. No published range is available.</p>;
  const low = Math.round(peak.low), high = Math.round(peak.high);
  const source = peak.source === "MECKI 2022" ? "MECKI 2022, patients with weak hearts on beta-blockers" : "Tanaka 2001";
  return (
    <p data-testid="peak-compare">
      Simulated top pulse: <strong>{top}</strong>. Range published for this age and heart ({source}
      {peak.spreadSource === "treadmill tests" && ", width from the treadmill tests"}): <strong>{low}–{high}</strong>.{" "}
      {top < low || top > high
        ? `They disagree: the simulation is ${top < low ? "below" : "above"} the published range.`
        : "The simulation is inside the published range."}
    </p>
  );
}

const PICTURE = [
  ["Lower chambers and left wall", "This patient's MRI, outlined by our AI."],
  ["How they move", "The full and the squeezed shape are measured. The moments between follow the measured left volume."],
  ["Tip and top of the lower chambers", "Partly guessed: MRI slices are 5 to 10 mm apart."],
  ["Upper chambers, valves, right wall (paler)", "Borrowed from an example heart (a healthy person's CT scan) and stretched to fit."],
  ["Arteries", "Borrowed from an example heart of another person. The MRI does not show them, so no narrowing is drawn."],
  ["Electric signal and wires", "Typical timing and paths from example hearts. This patient has no ECG."],
  ["Blood in the chambers", "Calculated from how the walls move, not measured."],
  ["Blood in the heart's arteries", "Drawn from typical flow, not measured."],
  ["Ends of the big pipes", "Drawn longer by us: the scan stops just above the heart."],
  ["Blue blood", "Real blood is never blue. The colour marks blood going to the lungs."],
] as const;

const CC_BY = ["CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"] as const;
const NC_SA = ["CC BY-NC-SA 4.0", "https://creativecommons.org/licenses/by-nc-sa/4.0/"] as const;

type Licence = readonly [name: string, url: string];
interface Credit {
  who: string;
  url: string;
  use: string;
  licence: Licence | null;
  note?: string;
}

/** What was built for this patient, so that no credit claims a value that is not on screen. */
const credits = (engine: string | undefined, rhythm: boolean, showBodyCredit: boolean): Credit[] => [
  {
    who: "ACDC cardiac MRI. Bernard et al., IEEE Transactions on Medical Imaging, 2018",
    url: "https://creatis.insa-lyon.fr/Challenge/acdc/databases.html",
    use: "The scans, expert outlines and recorded diagnoses.",
    licence: null,
    note: "No licence is stated for the official download; a public mirror lists CC BY-NC-SA 4.0. We treat it as non-commercial.",
  },
  { who: "Rodero et al., whole-heart CT meshes", url: "https://zenodo.org/records/4590294", use: "Example heart shape, changed.", licence: CC_BY },
  { who: "Riebel et al., wiring network", url: "https://zenodo.org/records/14699735", use: "Electric wiring, changed.", licence: CC_BY },
  { who: "Bransby and Paulsen, ImageCAS-X", url: "https://zenodo.org/records/23894668", use: "Heart arteries, changed.", licence: CC_BY },
  {
    who:
      "Mongin, García Romero and Alvero Cruz (2021). Treadmill Maximal Exercise Tests from the Exercise Physiology and " +
      "Human Performance Lab of the University of Malaga, version 1.0.1, PhysioNet, doi:10.13026/7ezk-j442",
    url: "https://physionet.org/content/treadmill-exercise-cardioresp/1.0.1/",
    use: "The healthy pulse and breathing model.",
    licence: NC_SA,
    note:
      "Non-commercial use only. The download's licence file says CC BY-NC-SA 4.0 and its web page says PhysioNet " +
      "Contributor Review Health Data License 1.5.0; we follow the stricter of both. No rows of the data are shared.",
  },
  {
    who: "OpenCRS",
    url: "https://github.com/Sheng-Ya/OpenCRS",
    use: engine?.startsWith("opencrs")
      ? "Heart and lung simulation engine."
      : "Tried as the exercise engine; no value shown here comes from it.",
    licence: ["MIT", "https://opensource.org/license/mit"],
  },
  {
    who: "Finitewave",
    url: "https://github.com/finitewave/Finitewave",
    use: rhythm
      ? "Electrical simulation of the chaotic rhythm."
      : "Tried for the chaotic rhythm; nothing shown here comes from it.",
    licence: ["MIT", "https://opensource.org/license/mit"],
  },
  ...(showBodyCredit ? [{
    who: "Quaternius, Universal Animation Library",
    url: "https://quaternius.com/packs/universalanimationlibrary.html",
    use: "3D body and movement.",
    licence: ["CC0", "https://creativecommons.org/publicdomain/zero/1.0/"] as const,
  }] : []),
  { who: "Inter typeface", url: "https://github.com/rsms/inter", use: "Page font.", licence: ["OFL 1.1", "https://openfontlicense.org/"] },
  {
    who: "PTB-XL 1.0.3",
    url: "https://physionet.org/content/ptb-xl/1.0.3/",
    use: "Training and testing the separate ECG model whose score is shown.",
    licence: CC_BY,
  },
  {
    who: "CODE-15% (Ribeiro et al.)",
    url: "https://zenodo.org/records/4916206",
    use: "Pretraining tried for the ECG model; it gave no measurable gain.",
    licence: null,
    note: "Open access on Zenodo; cite the authors.",
  },
];

const link = (url: string, words: string) => (
  <a href={url} target="_blank" rel="noreferrer">
    {words}
  </a>
);

interface Props {
  showBodyCredit?: boolean;
  exercise: ExerciseTable | null;
  /** Whether a computed rhythm was built for this patient. */
  rhythm: boolean;
  peak: Panel["peak"] | null;
  healthy: HealthyModel | null;
  /** Why a healthy file that was found is not used. */
  healthyProblem: string;
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <h4>{title}</h4>
      {children}
    </>
  );
}

export default function Method({ showBodyCredit = false, exercise, rhythm, peak, healthy, healthyProblem }: Props) {
  // The file's own words on how far its rise time can be trusted, and its list of what was not learned.
  const riseNote = record(record(healthy)?.meaning)?.rise_s;
  const assumed = record(healthy)?.assumed;
  const riseAssumed = Array.isArray(assumed) && assumed.includes("rise_s");
  return (
    <div data-testid="method">
      <Part title="Exercise simulation (simulated)">
        {exercise ? (
          <>
            <dl className="dd-pairs">
              <dt>Engine</dt>
              <dd>{exercise.engine}</dd>
              <dt>Fit error: filled volume of the left ventricle against the MRI</dt>
              <dd>{exercise.fit.full_error_pct}%</dd>
              <dt>Fit error: share pumped out against the MRI</dt>
              <dd>{exercise.fit.ef_error_points} points</dd>
              <dt>Oxygen use covered by the simulation</dt>
              <dd>
                {exercise.covers_o2_l_min[0]} to {exercise.covers_o2_l_min[1]} L/min
              </dd>
            </dl>
            <PeakCompare table={exercise} peak={peak} />
          </>
        ) : (
          <p>
            Exercise simulation not available for this patient. No exercise value is shown for this patient: no pulse,
            breathing, blood flow or blood pressure during exercise.
          </p>
        )}
      </Part>

      <Part title="Healthy comparison (learned from athletes' treadmill tests)">
        {healthy && !healthyProblem ? (
          <>
            <p>Model: {healthy.model}.</p>
            <ErrorTable {...healthyErrors(healthy)} />
            {riseAssumed && <p>The healthy line's rise time is assumed, not measured.</p>}
            {typeof riseNote === "string" && <p>{riseNote}</p>}
            <p>
              Its "rest" is standing on the treadmill, not a resting pulse. The tests raise the speed every minute or so,
              so what the line does during a long run at one speed was not seen in the data.
            </p>
          </>
        ) : (
          <p>Healthy comparison not available. {healthyProblem}</p>
        )}
      </Part>

      <Part title="Published formulas">
        <p>
          Oxygen need from speed: the American College of Sports Medicine (ACSM) walking and running equations. Top
          pulse: Tanaka 2001 (208 − 0.7 × age), or MECKI 2022 when the ejection fraction is 40% or less.
        </p>
      </Part>

      <Part title="What is assumed">
        <ul>
          {ASSUMPTIONS.map((a) => (
            <li key={a.id} data-assumption={a.id}>
              {a.text}
            </li>
          ))}
          <li>The patient's {RISE_S} s rise time is assumed, not measured.</li>
          <li>The MRI is played at {SCAN_BPM} beats a minute; the scan does not record the pulse.</li>
        </ul>
      </Part>

      <Part title="What in the heart picture is this patient's, and what is borrowed">
        <dl className="dd-list">
          {PICTURE.map(([what, how]) => (
            <div key={what}>
              <dt>{what}</dt>
              <dd>{how}</dd>
            </div>
          ))}
        </dl>
      </Part>

      <Part title="Credits and licences">
        <p>Non-commercial research only: some of these sources forbid commercial use.</p>
        <ul>
          {credits(exercise?.engine, rhythm, showBodyCredit).map((c) => (
            <li key={c.url}>
              {link(c.url, c.who)}. {c.use} {c.licence && <>Licence: {link(c.licence[1], c.licence[0])}. </>}
              {c.note}
            </li>
          ))}
        </ul>
      </Part>
    </div>
  );
}
