/**
 * Model families, in the spelling they are shown in. The provider reports a
 * full id (`claude-opus-5-5`, `claude-haiku-4-5-20251001`); the label shows the
 * family and its version, and the exact id stays in the tooltip.
 */
const MODEL_FAMILY_LABELS: ReadonlyArray<readonly [token: string, label: string]> = [
  ['opus', 'Opus'],
  ['sonnet', 'Sonnet'],
  ['haiku', 'Haiku'],
  ['fable', 'Fable'],
];

/** A version part is one or two digits; a longer run of digits is a release date (`20251001`). */
const VERSION_PART_PATTERN = /^\d{1,2}$/;

/**
 * The version an id carries, as "5.5": the numbers right after the family
 * (`claude-opus-5-5`), or right before it in the older order
 * (`claude-3-5-sonnet-20241022`). Empty when the id has none (`opus`).
 */
function readVersion(parts: string[], familyIndex: number): string {
  const after: string[] = [];
  for (let index = familyIndex + 1; index < parts.length && VERSION_PART_PATTERN.test(parts[index]); index += 1) {
    after.push(parts[index]);
  }
  if (after.length > 0) {
    return after.join('.');
  }

  const before: string[] = [];
  for (let index = familyIndex - 1; index >= 0 && VERSION_PART_PATTERN.test(parts[index]); index -= 1) {
    before.unshift(parts[index]);
  }
  return before.join('.');
}

/**
 * Shortens a reported model id to the label shown for it ("Opus 5.5"), or
 * `null` when there is nothing to show. Used by chat's MessageModelLabel and by
 * the model badges of subagent rows, delegated sub-sessions and the headers.
 *
 * An id from no known family is shown verbatim rather than dropped, so an
 * unrecognized model still reports itself honestly. A `[1m]` suffix is kept as
 * "1M" instead of being folded into the base model: Claude Code writes the
 * base id on assistant rows today, but if a provider ever reports the 1M
 * variant it must not read as the 200K one.
 */
export const formatAnsweringModelLabel = (model: string | null | undefined): string | null => {
  const reportedModel = model?.trim();
  if (!reportedModel) {
    return null;
  }

  const normalized = reportedModel.toLowerCase();
  const isOneMillion = normalized.endsWith('[1m]');
  const parts = normalized.replace(/\[1m\]$/, '').split('-');
  const familyIndex = parts.findIndex((part) => MODEL_FAMILY_LABELS.some(([token]) => part === token));
  const family = MODEL_FAMILY_LABELS.find(([token]) => (
    familyIndex >= 0 ? parts[familyIndex] === token : normalized.includes(token)
  ));
  if (!family) {
    return reportedModel;
  }

  const version = familyIndex >= 0 ? readVersion(parts, familyIndex) : '';
  return [family[1], version, isOneMillion ? '1M' : ''].filter(Boolean).join(' ');
};
