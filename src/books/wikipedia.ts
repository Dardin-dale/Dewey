/**
 * Wikipedia's search API as a spell-checker. Its "did you mean" suggestion
 * fixes typos and split/joined words ("brighthaven" -> "bright haven").
 * It also "corrects" perfectly good titles, so callers must verify the
 * suggestion against the catalog rather than trust it.
 */
const USER_AGENT = 'Dewey-BookBot/1.0 (https://github.com/logancrecraft/dewey)';
const TIMEOUT_MS = 8000;

interface SearchResponse {
  query?: { searchinfo?: { suggestion?: string } };
}

/** Wikipedia's spelling suggestion for `text`, or null if it has none. */
export async function suggestSpelling(text: string): Promise<string | null> {
  const params = new URLSearchParams({
    action: 'query',
    list: 'search',
    srsearch: text,
    srlimit: '1',
    format: 'json',
  });
  const response = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Wikipedia ${response.status}`);
  const data = (await response.json()) as SearchResponse;
  const suggestion = data.query?.searchinfo?.suggestion?.trim();
  return suggestion && suggestion.toLowerCase() !== text.trim().toLowerCase() ? suggestion : null;
}
