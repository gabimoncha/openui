/** Read a data field without following prototypes or invoking accessors. */
export function ownValue<T>(
  record: Record<string, T> | undefined | null,
  key: string,
): T | undefined {
  if (record == null) return undefined;
  const entry = Object.getOwnPropertyDescriptor(record, key);
  return entry && "value" in entry ? entry.value : undefined;
}
