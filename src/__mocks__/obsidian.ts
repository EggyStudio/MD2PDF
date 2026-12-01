// Runtime stand-in for the `obsidian` package, which ships type definitions only
// and therefore has no entry point for a test runner to resolve. Wired up by the
// `obsidian` alias in vitest.config.ts; TypeScript still typechecks against the
// real obsidian.d.ts, since the alias only applies to the test runner.
//
// Covers what the modules under test import. A test that needs real behaviour
// here should build its own fake for the narrow API it calls.

export class App {}

export class TFile {}

export class PluginSettingTab {
  app: App;
  /** Obsidian hands the tab the element it renders into. The real one carries
   *  Obsidian's own element helpers; a class list is all the tab reaches for. */
  containerEl: { addClass(cls: string): void; classes: string[] };
  constructor(app: App, _plugin: unknown) {
    this.app = app;
    const classes: string[] = [];
    this.containerEl = { classes, addClass: (cls: string) => { classes.push(cls); } };
  }
  refreshDomState(): void {}
  update(): void {}
}

/** A window. The modules under test only subclass it, so a shell is enough to
 *  let the class statement run. */
export class Modal {
  app: App;
  contentEl = { empty(): void {}, createEl(): unknown { return {}; } };
  constructor(app: App) {
    this.app = app;
  }
  setTitle(_text: string): this { return this; }
  open(): void {}
  close(): void {}
}

/** A row in a window or a settings page, which the cover window builds. */
export class Setting {
  constructor(_containerEl: unknown) {}
  setName(_name: string): this { return this; }
  addText(_cb: unknown): this { return this; }
  addTextArea(_cb: unknown): this { return this; }
  addButton(_cb: unknown): this { return this; }
}

export class ButtonComponent {
  setButtonText(_text: string): this {
    return this;
  }
  setTooltip(_tooltip: string): this {
    return this;
  }
  onClick(_cb: () => void): this {
    return this;
  }
}

/** Base class for Obsidian's unloadable components. Only ever subclassed, never
 *  instantiated, by the modules under test. */
export class Component {
  load(): void {}
  unload(): void {}
}

/** Stubbed out: no test renders Obsidian markdown. A test that needs it should
 *  build its own fake for the narrow API it calls. */
export const MarkdownRenderer = {
  render(): never {
    throw new Error("MarkdownRenderer is not available in tests");
  },
};

/** The app's interface language. English in a test, which needs no other. */
export function getLanguage(): string {
  return "en";
}

export function finishRenderMath(): never {
  throw new Error("finishRenderMath is not available in tests");
}

/** Network access has no place in a unit test, so fail loudly if something reaches it. */
export function requestUrl(): never {
  throw new Error("requestUrl is not available in tests");
}
