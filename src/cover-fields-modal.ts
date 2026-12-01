// Cover fields window (MD2PDF).
//
// The values every cover starts from, as named rows rather than the "key: value"
// lines the setting holds. A note that says the same in its own frontmatter
// still wins over them, which the window says at the top.
//
// Opened from the settings page and from the panel's sidebar, where the button
// shows only while a cover is chosen.

import { App, Modal, Setting } from "obsidian";
import type MarkdownPDFPlugin from "./main";
import { COVER_FIELDS, CoverField, formatDefaults, parseDefaults } from "./cover";
import type { Strings } from "./i18n";

/** The label each field carries, in the language the plugin speaks. */
function labelOf(field: CoverField, t: Strings): string {
  switch (field) {
    case "author": return t.coverAuthor;
    case "subtitle": return t.coverSubtitle;
    case "kind": return t.coverKind;
    case "course": return t.coverCourse;
    case "class": return t.coverClass;
    case "school": return t.coverSchool;
    case "organization": return t.coverOrganization;
    case "supervisor": return t.coverSupervisor;
    case "logo": return t.coverLogo;
  }
}

/** The lines of a settings value that no named row covers. */
export function otherLines(defaults: string): string {
  const known = new Set<string>(COVER_FIELDS);
  return defaults
    .split("\n")
    .filter((line) => {
      const m = line.match(/^\s*([^:#]+?)\s*:/);
      return line.trim() !== "" && !(m && known.has(m[1].toLowerCase()));
    })
    .join("\n");
}

export class CoverFieldsModal extends Modal {
  private readonly plugin: MarkdownPDFPlugin;
  private readonly values: Record<string, string>;
  private other: string;
  private readonly onSaved: (() => void) | undefined;

  constructor(app: App, plugin: MarkdownPDFPlugin, onSaved?: () => void) {
    super(app);
    this.plugin = plugin;
    this.values = { ...parseDefaults(plugin.settings.coverDefaults) };
    this.other = otherLines(plugin.settings.coverDefaults);
    this.onSaved = onSaved;
  }

  onOpen() {
    const t = this.plugin.t;
    const { contentEl } = this;
    this.setTitle(t.coverFields);
    contentEl.createEl("p", { cls: "md2pdf-modal-intro", text: t.coverFieldsIntro });

    for (const field of COVER_FIELDS) {
      new Setting(contentEl)
        .setName(labelOf(field, t))
        .addText((text) =>
          text
            .setValue(this.values[field] ?? "")
            .setPlaceholder(field)
            .onChange((v) => { this.values[field] = v; }),
        );
    }

    new Setting(contentEl)
      .setName(t.coverFieldsOther)
      .addTextArea((area) => {
        area.setValue(this.other).onChange((v) => { this.other = v; });
        area.inputEl.rows = 4;
        area.inputEl.addClass("md2pdf-modal-area");
      });

    new Setting(contentEl)
      .addButton((b) => b.setButtonText(t.cancel).onClick(() => this.close()))
      .addButton((b) => b.setButtonText(t.save).setCta().onClick(() => void this.save()));
  }

  private async save() {
    const named: Record<string, string> = {};
    for (const field of COVER_FIELDS) named[field] = this.values[field] ?? "";
    const lines = [formatDefaults(named), this.other.trim()].filter(Boolean).join("\n");
    this.plugin.settings.coverDefaults = lines;
    await this.plugin.saveSettingsAndRender();
    this.onSaved?.();
    this.close();
  }

  onClose() {
    this.contentEl.empty();
  }
}
