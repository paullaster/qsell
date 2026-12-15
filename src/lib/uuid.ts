const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a value is an id in the form the database keeps for a person, a record or a document. */
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/**
 * The ids in a list that are real ones, each once. A history names who did something by an id, but a step the system took, or a
 * tool, names itself by a word; asking the database for a person by such a word is refused, so only the real ids are asked for.
 */
export function uuidsOf(ids: readonly (string | null | undefined)[]): string[] {
  return [...new Set(ids.filter(isUuid))];
}
