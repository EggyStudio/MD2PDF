// The text slots of a header or footer bar, shared by the preview and the export.
//
// A bar has three slots. The two sides share the room left and right of the
// middle one equally, so text in the middle sits at the middle of the page
// whatever the sides hold, and text on a side never pushes the middle aside.
//
// Imports nothing from `obsidian`, so the tests reach all of it.

export type SlotPlace = "left" | "center" | "right";

/** Inline CSS for each slot inside a flex bar. */
export const SLOT_CSS: Record<SlotPlace, string> = {
  left: "flex:1 1 0;text-align:left;",
  center: "flex:0 1 auto;text-align:center;",
  right: "flex:1 1 0;text-align:right;",
};

/** The class a slot carries in the preview, styled there with SLOT_CSS. */
export const SLOT_CLASS: Record<SlotPlace, string> = {
  left: "md2pdf-hf-left",
  center: "md2pdf-hf-center",
  right: "md2pdf-hf-right",
};

export interface BarSlot {
  place: SlotPlace;
  text: string;
}

/** The slots of a bar, left to right. All three stay in the list when one is
 *  empty, since an empty side still holds the middle in place. None when the
 *  bar has no text at all. */
export function barSlots(left: string, center: string, right: string): BarSlot[] {
  if (!left && !center && !right) return [];
  return [
    { place: "left", text: left },
    { place: "center", text: center },
    { place: "right", text: right },
  ];
}

/** The preview's rules for the slot classes. */
export function slotRules(): string {
  return (Object.keys(SLOT_CSS) as SlotPlace[])
    .map((place) => `.${SLOT_CLASS[place]} { ${SLOT_CSS[place]} }`)
    .join("\n");
}

/** The inner HTML of a bar for the export document. `escape` makes the text
 *  safe to put between tags. */
export function barInnerHTML(left: string, center: string, right: string, escape: (s: string) => string): string {
  return barSlots(left, center, right)
    .map((slot) => `<span style="${SLOT_CSS[slot.place]}">${escape(slot.text)}</span>`)
    .join("");
}
