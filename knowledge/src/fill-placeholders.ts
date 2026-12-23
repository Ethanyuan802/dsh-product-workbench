// Only check editable text fields. Keep the untrimmed source for review and undo.
// A blank has no marker. A single X can be a selection or a model name.
export function isFillPlaceholder(value: string): boolean {
  return typeof value === 'string' &&
    /^(?:[XxＸｘ]{2,}|待填|待填写|请填写|待填报|请填报|待补充|请补充|请输入)$/u.test(value.trim())
}
