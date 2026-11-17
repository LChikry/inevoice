// The design model and its translation to Typst (PLAN task P1): the design
// as data, the record view a page is laid out from, the starter designs.
export {
  BlockSchema,
  DESIGN_VERSION,
  DesignRecordSchema,
  DesignSchema,
  FONT_FAMILIES,
  isStarterId,
  parseDesign,
  STARTER_DESIGN_IDS,
  ThemeSchema,
  type Block,
  type Color,
  type Design,
  type DesignRecord,
  type FontFamily,
  type TextStyle,
  type Theme,
} from "./design";
export { BASE_THEME, CLASSIC, COLUMNS, STARTER_DESIGNS, starterDesign } from "./starters";
export { backgroundsOf, contrastNeeded, contrastRatio, fixContrast, themeContrast, type ColorRole, type ContrastProblem } from "./contrast";
export {
  ACCENT_SWATCHES,
  copyName,
  DENSITY,
  FONT_PAIRINGS,
  MARGIN_PRESETS,
  NEUTRAL_TONES,
  pairingOf,
  toneOf,
  type FontPairing,
  type NeutralColors,
} from "./options";
export {
  recordView,
  type Field,
  type FieldMap,
  type FieldTarget,
  type FieldType,
  type LineView,
  type PageData,
  type PartyView,
  type ClosedField,
  type Plain,
  type ViewMode,
  type ViewOptions,
} from "./view";
export { FONTS_FILE, MAIN, TYPST_PROGRAM, typstFiles } from "./generate";
export * from "./fixtures";
