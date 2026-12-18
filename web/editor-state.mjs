import { reconcileColors } from "../shared/colors.mjs";
import { inferSignificanceKind } from "../shared/significance.mjs";

// Editor actions replace whole tables. Keep rows and original file bytes shared
// across history, but give every mutable control its own copy.
export function editProject(previous, change) {
  const next = {
    ...previous,
    mapping: Object.fromEntries(
      Object.entries(previous.mapping).map(([k, v]) => [
        k,
        Array.isArray(v) ? [...v] : v,
      ]),
    ),
    labels: { ...previous.labels },
    params: { ...previous.params },
    colors: { ...previous.colors },
    groupOrder: [...previous.groupOrder],
  };
  change(next);
  if (
    previous.data === next.data &&
    previous.recipeId === next.recipeId &&
    JSON.stringify(previous.mapping) === JSON.stringify(next.mapping)
  ) {
    next.mapping = previous.mapping;
    return next;
  }
  return reconcileColors(next);
}

export function syncSignificance(project) {
  if (project.recipeId === "volcano")
    project.params.pKind =
      inferSignificanceKind(project.mapping.p) ?? project.params.pKind;
}

export function compatibleFields(from, to) {
  const family = (recipe) =>
    recipe.example === "raincloud_data" ? "phenotype" : recipe.example;
  return (
    family(from) === family(to) &&
    from.roles.length === to.roles.length &&
    to.roles.every((r) =>
      from.roles.some(
        (s) => s.id === r.id && s.type === r.type && s.required === r.required,
      ),
    )
  );
}

export function changeTemplate(project, from, to, defaults, suggested) {
  const compatible = compatibleFields(from, to);
  const mapping = compatible ? project.mapping : { ...suggested };
  const params = { ...defaults };
  for (const key of [
    "fontFamily",
    "fontSize",
    "linewidth",
    "background",
    "omitMissing",
  ])
    params[key] = project.params[key];
  project.recipeId = to.id;
  project.params = params;
  project.mapping = mapping;
  if (!compatible) project.labels = { title: "", x: "", y: "", note: "" };
  // Horizontal bars use coord_flip and retain the original aesthetics.
  // The horizontal raincloud maps values directly onto X instead.
  else if (
    (from.id === "raincloud_horizontal") !==
    (to.id === "raincloud_horizontal")
  )
    [project.labels.x, project.labels.y] = [project.labels.y, project.labels.x];
  syncSignificance(project);
}

// Only these settings affect validation. Colors, dimensions and typography
// never require sending the entire observation table to /api/inspect.
const validationKeys = [
  "omitMissing",
  "pKind",
  "logX",
  "logAbundance",
  "normalization",
  "errorType",
  "cloudVisible",
  "boxVisible",
  "rainVisible",
  "flowGap",
  "radarMax",
  "xMin",
  "xMax",
  "yMin",
  "yMax",
];
export function validationSettings(project) {
  return JSON.stringify(validationKeys.map((k) => project.params[k]));
}

export function sameFigureData(a, b) {
  return (
    !!a &&
    !!b &&
    a.data === b.data &&
    a.recipeId === b.recipeId &&
    a.mapping === b.mapping
  );
}
