/** A bookmark as the API returns it. */
interface Bookmark {
  id: number;
  url: string;
  title: string;
  description: string;
  note: string;
  image: string;
  /** Name of the stored cover, or an empty string. */
  cover: string;
  cover_w: number;
  cover_h: number;
  /** When the cover was looked up. Empty while it is pending. */
  checked_at: string;
  tags: string[];
  /** Hidden tags: only used for searching. */
  keywords: string[];
  /** When it was archived. Empty when it is in the library. */
  archived_at: string;
  created_at: string;
  updated_at: string;
}

/** Globals from georg-ds, loaded with plain script tags. */
interface Window {
  georgTheme: {
    get(): { pref: string; accent: string };
    setTheme(theme: string): void;
    setAccent(accent: string): void;
    onChange(listener: () => void): void;
  };
  georgToast?: { show(text: string, options?: { key?: string }): void };
}
