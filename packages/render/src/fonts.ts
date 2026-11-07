/// <reference path="./assets.d.ts" />
import inter400 from "@inevoice/document/fonts/Inter-400.ttf?url";
import inter500 from "@inevoice/document/fonts/Inter-500.ttf?url";
import inter600 from "@inevoice/document/fonts/Inter-600.ttf?url";
import inter700 from "@inevoice/document/fonts/Inter-700.ttf?url";
import notoArabic400 from "@inevoice/document/fonts/NotoSansArabic_400Regular.ttf?url";
import notoArabic700 from "@inevoice/document/fonts/NotoSansArabic_700Bold.ttf?url";
import noto400 from "@inevoice/document/fonts/NotoSans_400Regular.ttf?url";
import noto400i from "@inevoice/document/fonts/NotoSans_400Regular_Italic.ttf?url";
import noto600 from "@inevoice/document/fonts/NotoSans_600SemiBold.ttf?url";
import noto700 from "@inevoice/document/fonts/NotoSans_700Bold.ttf?url";

/**
 * The fonts every page is set in, served by this app (never a CDN: the app
 * works offline). Inter for designs; Noto Sans and Noto Sans Arabic as the
 * fallback for scripts Inter lacks. The service worker precaches them (Q2).
 */
export const BUNDLED_FONTS: ReadonlyArray<{ name: string; url: string }> = [
  { name: "Inter-400.ttf", url: inter400 },
  { name: "Inter-500.ttf", url: inter500 },
  { name: "Inter-600.ttf", url: inter600 },
  { name: "Inter-700.ttf", url: inter700 },
  { name: "NotoSans_400Regular.ttf", url: noto400 },
  { name: "NotoSans_400Regular_Italic.ttf", url: noto400i },
  { name: "NotoSans_600SemiBold.ttf", url: noto600 },
  { name: "NotoSans_700Bold.ttf", url: noto700 },
  { name: "NotoSansArabic_400Regular.ttf", url: notoArabic400 },
  { name: "NotoSansArabic_700Bold.ttf", url: notoArabic700 },
];

export const BUNDLED_FONT_URLS: readonly string[] = BUNDLED_FONTS.map((f) => f.url);
