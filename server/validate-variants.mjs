import { variantIds } from "../shared/recipes-v6.mjs";
import { groupedRows, uniqueCombinations } from "./observation-keys.mjs";
export function validateVariants(p, rows, issues, warnings) {
  if (!variantIds.has(p.recipeId)) return;
  const id = p.recipeId,
    m = p.mapping,
    vals = (k) => rows.map((r) => r[m[k]]),
    unique = (k) => new Set(vals(k).map(String)).size;
  if (["binary_heatmap", "circular_heatmap"].includes(id)) {
    if (!uniqueCombinations(p, rows, "row", "column"))
      issues.push("Duplicate matrix cells must be resolved before plotting.");
    if (rows.length !== unique("row") * unique("column"))
      issues.push("Supply a complete matrix; missing cells are not zero.");
    if (
      id === "binary_heatmap" &&
      vals("value").some((v) => ![0, 1].includes(Number(v)))
    )
      issues.push("Binary heatmap accepts only explicit 0 or 1 values.");
    if (
      id === "circular_heatmap" &&
      p.params.normalization === "row_z" &&
      groupedRows(rows, m.row).some(
        (group) => new Set(group.map((r) => Number(r[m.value]))).size < 2,
      )
    )
      issues.push("Row standardization requires variation in every row.");
  }
  if (id === "correlation_bubble") {
    if (rows.length < 3 || !Array.isArray(m.columns) || m.columns.length < 2)
      issues.push(
        "Correlation requires at least two variables and three observations.",
      );
    if (m.columns?.some((c) => new Set(rows.map((r) => Number(r[c]))).size < 2))
      issues.push("Constant variables cannot be correlated.");
  }
  if (
    ["grouped_stacked_bar", "circular_bar"].includes(id) &&
    vals("value").some((v) => Number(v) < 0)
  )
    issues.push("Composition and sector values must be nonnegative.");
  if (id === "circular_bar" && unique("group") !== rows.length)
    issues.push("Supply one summary per category.");
  if (id === "bar_line" && unique("group") !== rows.length)
    issues.push("Supply one observed/reference pair per group.");
  if (
    id === "grouped_stacked_bar" &&
    !uniqueCombinations(p, rows, "group", "series", "component")
  )
    issues.push("Supply one summary per group, series and component.");
  if (
    ["phenotype", "factorial"].includes(p.data.exampleKind) ||
    id.startsWith("bar_") ||
    id.startsWith("grouped_")
  ) {
    if (!["bar_line", "grouped_stacked_bar"].includes(id)) {
      const cells = new Map();
      for (const r of rows) {
        const key = JSON.stringify([
          String(r[m.group]),
          String(r[m.series] ?? ""),
        ]);
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(Number(r[m.value]));
      }
      if (
        id === "grouped_violin" &&
        [...cells.values()].some((v) => v.length < 3 || new Set(v).size < 2)
      )
        issues.push("Each violin needs at least three varying observations.");
      if (
        !["grouped_violin", "grouped_box"].includes(id) &&
        p.params.errorType !== "none" &&
        [...cells.values()].some((v) => v.length < 2)
      )
        issues.push(
          "Each group needs at least two observations for error bars.",
        );
    }
  }
}
