// Infer only untransformed, explicitly named probabilities. A -log10(P) or
// significance score must never be fed through the logarithm a second time.
export function inferSignificanceKind(column) {
  if (typeof column !== "string") return undefined;
  const key = column
    .trim()
    .toLowerCase()
    .replace(/[\s_.-]+/g, "");
  if (
    /^(?:p(?:adj|adjust|adjusted)|(?:adj|adjusted)p(?:val(?:ue)?)?|fdr|q(?:val(?:ue)?)?|(?:校正|调整)后?(?:p值?|显著性))$/.test(
      key,
    )
  )
    return "adjusted";
  if (/^(?:raw)?p(?:val(?:ue)?|值)?$|^原始(?:p值?|显著性)$/.test(key))
    return "raw";
  return undefined;
}
