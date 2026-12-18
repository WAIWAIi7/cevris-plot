import { recipeById } from "../shared/catalog.mjs";

// R reads categories as text and measurements as numbers. Compare the same
// keys here without changing the source cells (e.g. sample '001' keeps its ID).
export function uniqueCombinations(project, rows, ...keys) {
  const { roles } = recipeById(project.recipeId);
  const fields = keys.map((key) => ({
    column: project.mapping[key],
    convert:
      roles.find((r) => r.id === key)?.type === "number" ? Number : String,
  }));
  const seen = new Set();
  for (const row of rows) {
    const key = JSON.stringify(
      fields.map(({ column, convert }) => convert(row[column])),
    );
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

export function groupedRows(rows, column) {
  if (!column) return [rows];
  return [...Map.groupBy(rows, (row) => String(row[column])).values()];
}
