export { cn } from "cn"

/** "Khalid Al Mansoori" -> "KM". */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return (first + last).toUpperCase();
}

/**
 * `values`, plus `current` first when it isn't one of them, so a select
 * keeps showing a value that is no longer offered.
 */
export function withCurrent<T extends string>(
  values: readonly T[],
  current: string | undefined,
) {
  return current && !values.includes(current as T)
    ? [current, ...values]
    : [...values];
}

/** Lookup by `id`, so table rows don't scan the whole list. */
export function indexById<T extends { id: string }>(items: T[]) {
  return new Map(items.map((item) => [item.id, item]));
}
