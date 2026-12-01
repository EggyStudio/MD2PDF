// Whether a finished layout still shows what an export would print.
//
// The preview is laid out on request (Ctrl+Enter, the render button) and after a
// setting changes, so the text in the panel can move on while the pages stay as
// they were. An export prints the text the panel holds, never an older one, and
// this decides when the pages have to be laid out again first.
//
// Imports nothing from `obsidian`, so the tests reach all of it.

/** What a layout was made from. */
export interface LayoutStamp {
  /** The panel's text when the render began. */
  source: string;
  /** The render that made it. A higher token means a render asked for later. */
  token: number;
}

/** True when the layout holds the panel's current text and no render has been
 *  asked for since it was made, neither one waiting out its delay nor one still
 *  running. */
export function layoutIsCurrent(stamp: LayoutStamp | null, source: string, latestToken: number): boolean {
  return stamp !== null && stamp.source === source && stamp.token === latestToken;
}
