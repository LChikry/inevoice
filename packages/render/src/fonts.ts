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
export const BUNDLED_FONT_URLS: readonly string[] = [
  inter400,
  inter500,
  inter600,
  inter700,
  noto400,
  noto400i,
  noto600,
  noto700,
  notoArabic400,
  notoArabic700,
];
