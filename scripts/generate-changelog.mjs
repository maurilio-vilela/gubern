// Gera CHANGELOG.md exclusivamente a partir de `git log` (C9-27).
// Agrupa por GUB-nnn citado no assunto; commits sem GUB vao para a secao
// final. Nenhum texto de entrada e inventado: cada linha e o assunto
// verbatim do commit. Regenerar com: node scripts/generate-changelog.mjs
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const log = execFileSync(
  "git",
  ["log", "--reverse", "--format=%H%x09%ad%x09%s", "--date=short"],
  { cwd: root, encoding: "utf8" },
);
const head = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();

const commits = log
  .split("\n")
  .filter(Boolean)
  .map((line) => {
    const [hash, date, ...rest] = line.split("\t");
    return { hash: hash.slice(0, 12), date, subject: rest.join("\t") };
  });

const groups = new Map();
for (const commit of commits) {
  const match = commit.subject.match(/GUB-[0-9]{3}/);
  const key = match ? match[0] : "sem GUB no assunto";
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(commit);
}

const keys = [...groups.keys()].sort((a, b) => {
  if (a === "sem GUB no assunto") return 1;
  if (b === "sem GUB no assunto") return -1;
  return a.localeCompare(b);
});

const lines = [
  "# Changelog — GUBERN",
  "",
  "Gerado automaticamente por `scripts/generate-changelog.mjs` a partir do",
  "`git log` (nenhuma entrada e escrita a mao; cada linha reproduz o assunto",
  "verbatim do commit). Nao editar manualmente: regenere com",
  "`node scripts/generate-changelog.mjs`.",
  "",
  `- Commits incluidos: ${commits.length}`,
  `- HEAD na geracao: ${head}`,
  `- Primeiro commit: ${commits[0].hash} (${commits[0].date}) ${commits[0].subject}`,
  `- Ultimo commit: ${commits[commits.length - 1].hash} (${commits[commits.length - 1].date}) ${commits[commits.length - 1].subject}`,
  "",
  "## Grupos (pelo primeiro GUB citado no assunto de cada commit)",
  "",
  "| Grupo | Commits | Primeiro | Ultimo |",
  "|-------|---------|----------|--------|",
  ...keys.map((key) => {
    const items = groups.get(key);
    const first = items[0];
    const last = items[items.length - 1];
    return `| ${key} | ${items.length} | ${first.hash} (${first.date}) | ${last.hash} (${last.date}) |`;
  }),
  "",
];

for (const key of keys) {
  lines.push(`## ${key} (${groups.get(key).length} commits)`, "");
  for (const commit of groups.get(key)) {
    lines.push(`- ${commit.hash} (${commit.date}) ${commit.subject}`);
  }
  lines.push("");
}

writeFileSync(join(root, "CHANGELOG.md"), lines.join("\n"), "utf8");
console.log(`CHANGELOG.md: ${commits.length} commits, ${keys.length} grupos`);
