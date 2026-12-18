import test from "node:test";
import assert from "node:assert/strict";
import { recipeById } from "../shared/catalog.mjs";
import { reconcileColors } from "../shared/colors.mjs";
import { exampleProject } from "../shared/examples.mjs";
import { createServer } from "node:http";
import { PRODUCT } from "../shared/identity.mjs";
import {
  selectService,
  instance,
  localUrl,
} from "../scripts/local-service.mjs";

test("launcher never reuses a different installation or follows a redirected session", async (t) => {
  let body = {
    app: PRODUCT.slug,
    version: PRODUCT.version,
    token: "a".repeat(64),
    instance: "other",
  };
  const server = createServer((req, res) => {
    if (!body) res.writeHead(302, { Location: "/elsewhere" });
    else res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address();
  await assert.rejects(selectService(String(port)), /No available/);
  body.instance = instance;
  assert.deepEqual(await selectService(String(port)), { port, running: true });
  body.version = "0.7.2";
  await assert.rejects(selectService(String(port)), /No available/);
  body = null;
  await assert.rejects(selectService(String(port)), /No available/);
  assert.throws(() => localUrl(65536));
  await assert.rejects(selectService("47831/other"), /Invalid/);
});
import {
  changeTemplate,
  compatibleFields,
  editProject,
  sameFigureData,
  syncSignificance,
  validationSettings,
} from "../web/editor-state.mjs";

test("30 slider history entries share one 24,000-point table and preserve old values", () => {
  const first = exampleProject("manhattan");
  let current = first;
  const initial = first.params.pointSize;
  for (let i = 1; i <= 30; i++) {
    current = editProject(current, (p) => {
      p.params.pointSize = initial + i / 10;
    });
    assert.equal(current.data, first.data);
    assert.equal(current.originalData, first.originalData);
    assert.equal(sameFigureData(first, current), true);
    assert.equal(validationSettings(first), validationSettings(current));
  }
  assert.equal(first.params.pointSize, initial);
  assert.notEqual(current.params.pointSize, initial);
});

test("changing charts preserves compatible measurements and uses the target geometry", () => {
  const source = reconcileColors(exampleProject("raincloud"));
  source.data.synthetic = false;
  source.data.columns.push("Yield");
  source.mapping.value = "Yield";
  source.labels.y = "Yield (g)";
  const next = (id) =>
    editProject(source, (draft) =>
      changeTemplate(
        draft,
        recipeById(source.recipeId),
        recipeById(id),
        exampleProject(id).params,
        { value: "Other" },
      ),
    );
  const bar = next("bar_plain");
  assert.equal(bar.mapping.value, "Yield");
  assert.equal(bar.labels.y, "Yield (g)");
  assert.equal(bar.data, source.data);
  assert.deepEqual(bar.colors, source.colors);
  assert.equal(bar.params.showPoints, false);
  assert.equal(next("bar_horizontal").labels.y, "Yield (g)");
  assert.equal(next("raincloud_horizontal").labels.x, "Yield (g)");
  assert.equal(next("scatter").labels.y, "");
  assert.equal(source.labels.y, "Yield (g)");
  assert(!sameFigureData(source, bar));
  assert(!compatibleFields(recipeById("scatter"), recipeById("roc")));
});

test("P-column edits update the axis type and unrelated edits preserve a manual choice", () => {
  const p = exampleProject("volcano");
  p.mapping.p = "P.Value";
  syncSignificance(p);
  assert.equal(p.params.pKind, "raw");
  const manual = editProject(p, (q) => {
    q.params.pKind = "adjusted";
  });
  const next = editProject(manual, (q) => {
    q.params.alpha = 0.35;
  });
  assert.equal(next.params.pKind, "adjusted");
  assert.notEqual(validationSettings(next), validationSettings(p));
  assert.equal(p.params.pKind, "raw");
});

test("changing a matrix mapping or table invalidates the last frame, including on undo", () => {
  const p = exampleProject("pca");
  const q = editProject(p, (d) => {
    d.mapping.columns.pop();
  });
  assert.equal(q.mapping.columns.length + 1, p.mapping.columns.length);
  assert(!sameFigureData(p, q));
  assert(!sameFigureData(q, p));
  assert(!sameFigureData(p, { ...p, data: structuredClone(p.data) }));
});

test("color history owns its labels, swatches and display order", () => {
  const p = reconcileColors(exampleProject("bar"));
  const saved = structuredClone(p);
  const q = editProject(p, (d) => {
    d.labels.x = "Other";
    d.groupOrder.reverse();
    d.colors[d.groupOrder[0]] = "#AABBCC";
  });
  assert.deepEqual(p, saved);
  assert.notDeepEqual(p.groupOrder, q.groupOrder);
  assert.notDeepEqual(p.colors, q.colors);
});
