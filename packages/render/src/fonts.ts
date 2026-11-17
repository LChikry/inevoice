/// <reference path="./assets.d.ts" />
import inter400 from "@inevoice/document/fonts/Inter-400.ttf?url";
import inter500 from "@inevoice/document/fonts/Inter-500.ttf?url";
import inter600 from "@inevoice/document/fonts/Inter-600.ttf?url";
import inter700 from "@inevoice/document/fonts/Inter-700.ttf?url";
import notoArabic400 from "@inevoice/document/fonts/NotoSansArabic_400Regular.ttf?url";
import plex400 from "@inevoice/document/fonts/IBMPlexSans_400Regular.ttf?url";
import plex500 from "@inevoice/document/fonts/IBMPlexSans_500Medium.ttf?url";
import plex600 from "@inevoice/document/fonts/IBMPlexSans_600SemiBold.ttf?url";
import plex700 from "@inevoice/document/fonts/IBMPlexSans_700Bold.ttf?url";
import playfair400 from "@inevoice/document/fonts/PlayfairDisplay_400Regular.ttf?url";
import playfair500 from "@inevoice/document/fonts/PlayfairDisplay_500Medium.ttf?url";
import playfair600 from "@inevoice/document/fonts/PlayfairDisplay_600SemiBold.ttf?url";
import playfair700 from "@inevoice/document/fonts/PlayfairDisplay_700Bold.ttf?url";
import sourceSans400 from "@inevoice/document/fonts/SourceSans3_400Regular.ttf?url";
import sourceSans500 from "@inevoice/document/fonts/SourceSans3_500Medium.ttf?url";
import sourceSans600 from "@inevoice/document/fonts/SourceSans3_600SemiBold.ttf?url";
import sourceSans700 from "@inevoice/document/fonts/SourceSans3_700Bold.ttf?url";
import sourceSerif400 from "@inevoice/document/fonts/SourceSerif4_400Regular.ttf?url";
import sourceSerif500 from "@inevoice/document/fonts/SourceSerif4_500Medium.ttf?url";
import sourceSerif600 from "@inevoice/document/fonts/SourceSerif4_600SemiBold.ttf?url";
import sourceSerif700 from "@inevoice/document/fonts/SourceSerif4_700Bold.ttf?url";
import notoArabic500 from "@inevoice/document/fonts/NotoSansArabic_500Medium.ttf?url";
import notoArabic600 from "@inevoice/document/fonts/NotoSansArabic_600SemiBold.ttf?url";
import notoArabic700 from "@inevoice/document/fonts/NotoSansArabic_700Bold.ttf?url";
import noto400 from "@inevoice/document/fonts/NotoSans_400Regular.ttf?url";
import noto400i from "@inevoice/document/fonts/NotoSans_400Regular_Italic.ttf?url";
import noto600 from "@inevoice/document/fonts/NotoSans_600SemiBold.ttf?url";
import noto700 from "@inevoice/document/fonts/NotoSans_700Bold.ttf?url";
import notoJP from "@inevoice/document/fonts/NotoSansJP-Regular.otf?url";
import notoKR from "@inevoice/document/fonts/NotoSansKR-Regular.otf?url";
import notoSC from "@inevoice/document/fonts/NotoSansSC-Regular.otf?url";
import notoTC from "@inevoice/document/fonts/NotoSansTC-Regular.otf?url";
import { OPTIONAL_FAMILIES, type OptionalFontId } from "./scripts";

/**
 * The fonts every page is set in, served by this app (never a CDN: the app
 * works offline). The design families (`FONT_FAMILIES`: Inter, Noto Sans,
 * and DS1's Source Serif 4, Source Sans 3, Playfair Display, IBM Plex
 * Sans), each in 400–700; Noto Sans and Noto Sans Arabic (400–700, so an
 * Arabic title at 600 prints as heavy as the Latin beside it) as the
 * fallback for scripts they lack. Every worker loads them all, so changing
 * a design's fonts is one render, never a new worker. The service worker
 * precaches them (Q2).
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
  { name: "NotoSansArabic_500Medium.ttf", url: notoArabic500 },
  { name: "NotoSansArabic_600SemiBold.ttf", url: notoArabic600 },
  { name: "NotoSansArabic_700Bold.ttf", url: notoArabic700 },
  { name: "IBMPlexSans_400Regular.ttf", url: plex400 },
  { name: "IBMPlexSans_500Medium.ttf", url: plex500 },
  { name: "IBMPlexSans_600SemiBold.ttf", url: plex600 },
  { name: "IBMPlexSans_700Bold.ttf", url: plex700 },
  { name: "PlayfairDisplay_400Regular.ttf", url: playfair400 },
  { name: "PlayfairDisplay_500Medium.ttf", url: playfair500 },
  { name: "PlayfairDisplay_600SemiBold.ttf", url: playfair600 },
  { name: "PlayfairDisplay_700Bold.ttf", url: playfair700 },
  { name: "SourceSans3_400Regular.ttf", url: sourceSans400 },
  { name: "SourceSans3_500Medium.ttf", url: sourceSans500 },
  { name: "SourceSans3_600SemiBold.ttf", url: sourceSans600 },
  { name: "SourceSans3_700Bold.ttf", url: sourceSans700 },
  { name: "SourceSerif4_400Regular.ttf", url: sourceSerif400 },
  { name: "SourceSerif4_500Medium.ttf", url: sourceSerif500 },
  { name: "SourceSerif4_600SemiBold.ttf", url: sourceSerif600 },
  { name: "SourceSerif4_700Bold.ttf", url: sourceSerif700 },
];

export const BUNDLED_FONT_URLS: readonly string[] = BUNDLED_FONTS.map((f) => f.url);

/**
 * The fonts loaded only when a document needs them (PLAN decision 26; which
 * one for which characters: `scripts.ts`). Served by this app like the
 * others, but not precached: the service worker keeps each from its first
 * use (`apps/web/vite.config.ts`, the `.otf` rule), so a script works
 * offline once it has been used.
 */
export const OPTIONAL_FONTS: Readonly<Record<OptionalFontId, { name: string; url: string; family: string }>> = {
  jp: { name: "NotoSansJP-Regular.otf", url: notoJP, family: OPTIONAL_FAMILIES.jp },
  sc: { name: "NotoSansSC-Regular.otf", url: notoSC, family: OPTIONAL_FAMILIES.sc },
  tc: { name: "NotoSansTC-Regular.otf", url: notoTC, family: OPTIONAL_FAMILIES.tc },
  kr: { name: "NotoSansKR-Regular.otf", url: notoKR, family: OPTIONAL_FAMILIES.kr },
};
