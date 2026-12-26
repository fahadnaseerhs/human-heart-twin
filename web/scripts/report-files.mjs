// Two things the page shows straight from the repository: the project report, and the saved answer for each of the 100
// patients. Both are read when the app is built, so the page can never show another copy. Nothing is worked out here.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const REPO = new URL("../../", import.meta.url);
const file = (path) => fileURLToPath(new URL(path, REPO));
const REPORT = file("docs/PROJECT_REPORT.md");
const ANSWERS = file("reports/tables/m6_nested_cv.json");

/** Every patient's recorded group and the answer of a model that had not seen that patient. No patient number is passed on. */
export function answers(saved) {
  return Object.entries(saved.per_patient_oof)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([pid, p]) => {
      if (!/^patient(0\d\d|100)$/.test(pid)) throw new Error(`${pid} is not one of the 100 training patients`);
      if (p.model_name !== "logreg") throw new Error(`${pid} was answered by ${p.model_name}, not logreg`);
      return { recorded: p.true_group, predicted: p.top_class, chance: p.probabilities[p.top_class] };
    });
}

const PARTS = {
  "virtual:project-report": async () => readFile(REPORT, "utf8"),
  "virtual:all-answers": async () => answers(JSON.parse(await readFile(ANSWERS, "utf8"))),
};

export function reportFiles() {
  return {
    name: "heart-twin-report",
    resolveId: (id) => (id in PARTS ? `\0${id}` : undefined),
    async load(id) {
      const read = id.startsWith("\0") && PARTS[id.slice(1)];
      if (!read) return;
      this.addWatchFile(id.endsWith("report") ? REPORT : ANSWERS);
      return `export default ${JSON.stringify(await read())}`;
    },
  };
}
