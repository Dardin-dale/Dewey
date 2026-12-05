/**
 * Book metadata shared by both bots.
 */
export interface BookInfo {
  title: string;
  authors: string[];
  /** Publisher/catalog description, plain text (HTML stripped) */
  description?: string;
  /** Cover image URL (medium size) */
  coverUrl?: string;
  /** First publication year */
  year?: number;
  pageCount?: number;
  /** Average rating on a 5-point scale */
  rating?: number;
  ratingsCount?: number;
  subjects?: string[];
  isbn?: string;
  /** The catalog's subtitle, when it files one separately ("Sapiens" / "A Brief History of Humankind") */
  subtitle?: string;
  /** Link to the record this came from */
  url: string;
  /** Human-readable source name for attribution */
  source: 'Open Library' | 'Google Books';
}

/** A user-typed title, optionally with the author split off. */
export interface BookQuery {
  title: string;
  author?: string;
  /** What followed a colon in the typed title, when `title` is only the part before it. */
  subtitle?: string;
}

/** The outcome of looking a title up, including near misses for a "did you mean". */
export interface BookLookup {
  /** The matched book, or null when nothing matched confidently */
  info: BookInfo | null;
  /**
   * Set when the match came from a corrected or relaxed search rather than
   * the text the user typed, so the reply can say what it searched for.
   */
  correctedFrom?: string;
  /** The lookup step that found the match (see STEPS in lookup.ts) */
  matchedBy?: string;
  /** Close-but-not-confident candidates, best first (empty when info is set) */
  suggestions: BookInfo[];
}
