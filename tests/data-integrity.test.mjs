import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ExcelJS from "exceljs";
import { csv, importFile } from "../server/import.mjs";
import {
  numeric,
  recommendations,
  suggestMapping,
  transform,
  validateData,
} from "../server/model.mjs";
import { CATALOG } from "../shared/catalog.mjs";
import { exampleProject } from "../shared/examples.mjs";
import { inferSignificanceKind } from "../shared/significance.mjs";

const loadTable = async (text, name = "input.csv") =>
  (await importFile({ name, base64: Buffer.from(text).toString("base64") }))
    .data;

test("every downloadable CSV preserves chart roles and valid rows on upload, even after column reversal", async () => {
  for (const recipe of CATALOG) {
    const p = exampleProject(recipe.id);
    const data = await loadTable(csv(p.data));
    assert.equal(data.rows.length, p.data.rows.length, recipe.id);
    for (const reversed of [false, true]) {
      if (reversed) data.columns.reverse();
      const mapping = suggestMapping(recipe.id, data);
      for (const role of recipe.roles) {
        const expected = p.mapping[role.id];
        assert.deepEqual(
          mapping[role.id],
          reversed && Array.isArray(expected)
            ? expected.toReversed()
            : expected,
          recipe.id + " / " + role.id,
        );
      }
      const check = validateData({ ...p, data, mapping });
      assert.equal(check.ok, true, recipe.id + " " + check.issues.join());
      assert.equal(check.usedRows, data.rows.length, recipe.id);
    }
  }
});

test("XLSX formulas retain zero, false and date results, skipping empty rows", async () => {
  const book = new ExcelJS.Workbook(),
    sheet = book.addWorksheet("Data");
  sheet.addRow(["Zero", "Present", "Date"]);
  sheet.getRow(250).values = [
    { formula: "1-1", result: 0 },
    { formula: "1=2", result: false },
    { formula: "DATE(2025,3,2)", result: new Date("2025-03-02T00:00Z") },
  ];
  sheet.getCell("C250").numFmt = "yyyy-mm-dd";
  const { data, profile } = await importFile({
    name: "formula.xlsx",
    base64: Buffer.from(await book.xlsx.writeBuffer()).toString("base64"),
  });
  assert.deepEqual(data.rows, [
    { Zero: 0, Present: false, Date: "2025-03-02" },
  ]);
  assert.equal(profile[0].type, "number");
  assert.equal(profile[1].missing, 0);
});

test("mixed delimiters preserve field boundaries or stop on an ambiguous table", async () => {
  const data = await loadTable(
    "ID\tUnit, value\tNext\nA\t1,5\t3\nB\t2,4\t4",
    "tab.txt",
  );
  assert.deepEqual(data.rows[0], { ID: "A", "Unit, value": "1,5", Next: "3" });
  const semicolon = await loadTable("ID;Unit, value;Next\nA;1.5;3\nB;2.4;4");
  assert.equal(semicolon.rows[0]["Unit, value"], "1.5");
  await assert.rejects(loadTable("ID;Unit, value\nA;1,5\nB;2,4"), /分隔符/);
  await assert.rejects(loadTable("ID,Val\0ue\nA,2"), /编码/);
  await assert.rejects(loadTable("__proto__,Value\nA,2"), /保留名称/);
});

test("numeric strings survive a CSV round trip but spreadsheet expressions and JS literals do not become measures", async () => {
  const measures = ["+2.05e-3", "-2.0", ".5", "4.", "-.07"];
  const result = await loadTable(
    csv({
      columns: ["Value"],
      rows: measures.map((Value) => ({ Value })),
    }),
  );
  assert.deepEqual(
    result.rows.map((r) => r.Value),
    measures,
  );
  assert(measures.every(numeric));
  for (const value of ["0b11", "0o11", "+1+2", "1e999", false, null, " "])
    assert.equal(numeric(value), false);
});

test("DESeq2 and limma recognize adjusted P first, Manhattan prefers raw, and log-transformed columns are not guessed", async () => {
  for (const name of [
    "padj",
    "FDR",
    "adj.P.Val",
    "p.adjust",
    "qvalue",
    "校正后 P 值",
  ])
    assert.equal(inferSignificanceKind(name), "adjusted");
  for (const name of ["p", "P.Val", "pvalue", "P 值", "raw_p_value"])
    assert.equal(inferSignificanceKind(name), "raw");
  for (const name of [null, "-log10 P", "PCA", "score"])
    assert.equal(inferSignificanceKind(name), undefined);
  const data = await loadTable(
    "gene,baseMean,log2FoldChange,lfcSE,stat,pvalue,padj\nA,123,2.4,0.3,8,0.001,0.02\nB,52,-1.7,0.4,-4.25,0.025,0.08",
  );
  assert.deepEqual(suggestMapping("volcano", data), {
    effect: "log2FoldChange",
    p: "padj",
    label: "gene",
  });
  assert(recommendations(data).results.some(({ id }) => id === "volcano"));
  assert.deepEqual(suggestMapping("ma", data), {
    x: "baseMean",
    effect: "log2FoldChange",
  });
  const marker = await loadTable(
    "chr,pos,padj,P\n1,453,0.4,0.01\n2,88,0.3,0.005",
  );
  assert.equal(suggestMapping("manhattan", marker).p, "P");
  const logged = await loadTable(
    "gene,logFC,SE,-log10(P)\nA,1.3,0.2,0.8\nB,-2.9,0.1,0.9",
  );
  assert.equal(suggestMapping("volcano", logged).p, undefined);
  const unrelated = await loadTable("Group,P.Value,Height\n1,0.3,9\n2,0.05,8");
  assert.equal(suggestMapping("volcano", unrelated).effect, undefined);
  assert.equal(suggestMapping("enrichment", unrelated).p, undefined);
  assert.equal(suggestMapping("bar", unrelated).value, "Height");
});

test("CLI volcano creation infers raw P, preserves explicit overrides and reports a possible label mismatch", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "cevris-volcano-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL("../scripts/figure.mjs", import.meta.url));
  await writeFile(
    join(dir, "in.csv"),
    "gene,logFC,P.Value\nA,1.4,0.03\nB,-1.3,0.8",
  );
  for (const override of [false, true]) {
    const spec = { input: "in.csv", recipeId: "volcano" };
    if (override) spec.params = { pKind: "adjusted" };
    await writeFile(join(dir, "spec.json"), JSON.stringify(spec));
    const output = execFileSync(
      process.execPath,
      [cli, "create", "--spec", "spec.json", "--out", "saved.json"],
      { cwd: dir, windowsHide: true, encoding: "utf8" },
    );
    const p = JSON.parse(await readFile(join(dir, "saved.json"), "utf8"));
    assert.equal(p.params.pKind, override ? "adjusted" : "raw");
    assert.match(
      JSON.parse(output).check.warnings.join(),
      override ? /不一致/ : /原始显著性/,
    );
  }
});

test("resetting a filter restores records without changing a manually selected raw P column", async () => {
  const data = await loadTable(
    "Gene,logFC,pvalue,padj\nA,1.4,0.02,0.06\nB,-1.7,0.01,0.03",
  );
  const p = exampleProject("volcano");
  p.data = data;
  p.originalData = structuredClone(data);
  p.mapping = { label: "Gene", effect: "logFC", p: "pvalue" };
  p.params.pKind = "raw";
  const filtered = transform(p, { kind: "filter", column: "Gene", equals: "A" });
  const restored = transform(filtered, { kind: "reset" });
  assert.equal(filtered.data.rows.length, 1);
  assert.equal(restored.data.rows.length, 2);
  assert.deepEqual(restored.mapping, p.mapping);
  assert.equal(restored.params.pKind, "raw");
});

test("numeric group codes and identifiers do not leak into feature matrices", async () => {
  const data = await loadTable(
    "Sample,Group,Height,Weight\n001,1,10,2\n002,1,18,3\n003,2,11,1",
  );
  assert.deepEqual(suggestMapping("scree", data).columns, ["Height", "Weight"]);
  for (const id of [
    "pca",
    "pca_biplot",
    "parallel_coordinates",
    "scatter_matrix",
  ]) {
    const mapping = suggestMapping(id, data);
    assert.equal(mapping.group, "Group");
    assert.deepEqual(mapping.columns, ["Height", "Weight"]);
    mapping.columns.push("Group");
    const check = validateData({ ...exampleProject(id), data, mapping });
    assert.match(check.issues.join(), /分组列/);
  }
  const malformed = await loadTable(
    "Sample,Group,Value,Other\n003,A,not-a-number,8\n004,B,5,3",
  );
  const mapping = suggestMapping("bar", malformed);
  assert.equal(mapping.value, "Value");
  assert.equal(
    validateData({ ...exampleProject("bar"), data: malformed, mapping }).ok,
    false,
  );
});

test("duplicate coordinates use numeric keys while sample labels retain leading zeros", async () => {
  for (const id of ["line", "stacked_area", "bump"]) {
    const data = await loadTable("Group,X,Y\nA,1,1\nA,1.0,2\nA,2,3");
    const mapping = suggestMapping(id, data);
    assert.equal(
      validateData({ ...exampleProject(id), data, mapping }).ok,
      false,
      id,
    );
    assert.equal(data.rows[1].X, "1.0");
  }
  const data = await loadTable(
    "Subject,Stage,Value\n001,Pre,2\n1,Pre,3\n001,Post,3\n1,Post,5",
  );
  const project = {
    ...exampleProject("paired"),
    data,
    mapping: suggestMapping("paired", data),
  };
  assert.equal(validateData(project).ok, true);
  data.rows[0].Subject = 1;
  assert.match(validateData(project).issues.join(), /同一个体/);
});

test("wide matrix conversion handles all heatmap variants and refuses duplicate measurements before expanding", async () => {
  const data = await loadTable("Gene,S1,S2\nA,1,0\nB,0,1");
  const action = {
    kind: "wideToLong",
    idColumn: "Gene",
    valueColumns: ["S1", "S2"],
  };
  for (const id of [
    "heatmap",
    "clustered_heatmap",
    "circular_heatmap",
    "binary_heatmap",
  ]) {
    const p = { ...exampleProject(id), data, originalData: data };
    const long = transform(p, action);
    assert.deepEqual(long.mapping, {
      row: "行名称",
      column: "列名称",
      value: "数值",
    });
    assert.equal(validateData(long).ok, true, id);
    assert.throws(
      () => transform(p, { ...action, valueColumns: ["S1", "S1"] }),
      /重复/,
    );
  }
});
