// main.ts — Token Radar v3 entrypoint (Node 22, stdlib only).
// Reads the sealed snapshot, builds the 198-row board with lib/model.ts,
// writes board.json + data.js, copies dashboard/ and screenshots/ into the
// output dir, and writes dossier.json via buildDossier from vendor/.
// Deterministic: the same snapshot bytes always produce the same bytes.
// (No Date.now, no Math.random anywhere in this program.)
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBoard } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

const REPO_ROOT = path.dirname(fileURLToPath(import.meta.url));

function argValue(argv: string[], flag: string): string | null {
  const i = argv.indexOf(flag);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const inputPath = argValue(argv, "--input")
    ?? (process.env.MAKEFUN_INPUT_DIR
      ? path.join(process.env.MAKEFUN_INPUT_DIR, "snapshot.json")
      : "/input/snapshot.json");
  const outDir = argValue(argv, "--output")
    ?? process.env.MAKEFUN_OUTPUT_DIR
    ?? "/output";
  const snapshot = JSON.parse(fs.readFileSync(inputPath, "utf8"));
  const { rows, stats, ledger, validation } = buildBoard(snapshot);
  fs.mkdirSync(outDir, { recursive: true });
  // board.json: the ranked board the gate checks.
  const board = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    model: "huber-loglog-v3",
    checksum: stats.checksum,
    rows,
  };
  fs.writeFileSync(path.join(outDir, "board.json"), JSON.stringify(board, null, 2) + "\n");
  // data.js lives beside the dashboard dir (not inside it) so the dossier
  // text stays inside its 64 KB budget for the page source itself.
  const dataJs = "window.RADAR_DATA = "
    + JSON.stringify({ stats, ledger, validation, rows }, null, 2) + ";\n";
  fs.writeFileSync(path.join(outDir, "data.js"), dataJs);
  fs.cpSync(path.join(REPO_ROOT, "dashboard"), path.join(outDir, "dashboard"), { recursive: true });
  fs.cpSync(path.join(REPO_ROOT, "screenshots"), path.join(outDir, "screenshots"), { recursive: true });
  // dossier.json: whatever buildDossier returns, write it in the form the
  // gate compares byte for byte; if it writes the file itself, leave it.
  const dossierPath = path.join(outDir, "dossier.json");
  const result: unknown = await buildDossier(outDir, { text_max_bytes: 65536 });
  if (result instanceof Uint8Array) {
    fs.writeFileSync(dossierPath, result);
  } else if (typeof result === "string") {
    fs.writeFileSync(dossierPath, result);
  } else if (result !== undefined && result !== null) {
    fs.writeFileSync(dossierPath, JSON.stringify(result, null, 2) + "\n");
  }
  if (!fs.existsSync(dossierPath)) {
    throw new Error("buildDossier did not write dossier.json and returned nothing usable");
  }
  console.log(`board: ${rows.length} rows, total implied $${stats.totalImpliedUsd.toLocaleString("en-US")}`);
  console.log(`top: #1 ${rows[0].name} implied $${rows[0].implied_value_usd.toLocaleString("en-US")}, launch $${rows[0].launch_value_usd.toLocaleString("en-US")}`);
  console.log(`curve: ln(mcap) = ${stats.curve.a.toFixed(3)} + ${stats.curve.b.toFixed(3)} ln(tvl), R2=${stats.curve.r2.toFixed(3)}, comps=${stats.curve.n}`);
  console.log(`ledger: ${ledger.ranked} ranked + ${ledger.comps} comps + ${ledger.setAside} set aside = ${ledger.total}`);
  console.log(`validation: terms ${stats.termsKept}/${stats.termsTested} kept, Brier=${stats.brier.toFixed(3)}, AUC=${stats.auc.toFixed(3)}, range coverage=${(stats.rangeCoverage * 100).toFixed(1)}%`);
}

main().catch((e) => { console.error(e); process.exit(1); });
