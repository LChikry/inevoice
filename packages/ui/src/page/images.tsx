import { imagePath } from "@inevoice/document";
import type { MediaType } from "@inevoice/core";
import type { EngineClient } from "@inevoice/engine";
import type { ImageFile } from "@inevoice/render";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useCommand, useEngine } from "../engine";
import { prepareImage } from "./imageImport";

/**
 * Images on the page (DS3): read from storage by hash, kept for the session
 * — an asset's bytes never change, so a hash read once is never read
 * again — and handed to the view (paths) and the renderer (files).
 */
type Loaded = { path: string; bytes: Uint8Array; mediaType: MediaType } | null;
const cache = new Map<string, Promise<Loaded>>();

function load(engine: EngineClient, hash: string): Promise<Loaded> {
  let p = cache.get(hash);
  if (!p) {
    p = engine.readAsset(hash).then(
      (found) => {
        const path = found ? imagePath(hash, found.mediaType as MediaType) : undefined;
        return found && path ? { path, bytes: found.bytes, mediaType: found.mediaType as MediaType } : null;
      },
      () => null,
    );
    // A miss is not kept: the asset may be stored a moment later (an import).
    void p.then((r) => r ?? cache.delete(hash));
    cache.set(hash, p);
  }
  return p;
}

export interface PageImages {
  /** What `ViewOptions.images` takes: a key (`logo`, `signature`, a picture's hash) → its path. */
  paths: Record<string, string>;
  /** The files behind them, once each. */
  files: ImageFile[];
  /** False until the first set has loaded: the page waits for it rather than flash its images in. */
  ready: boolean;
}

/**
 * The images for `wanted` (key → asset hash). While a new set loads, the
 * last complete one stays — a replaced logo swaps in one render, never
 * through an empty place.
 */
export function usePageImages(wanted: Readonly<Record<string, string | undefined>> | undefined): PageImages {
  const engine = useEngine();
  // `undefined`: not known yet — nothing is read, and the images are not ready.
  const signature = wanted === undefined ? "" : JSON.stringify(Object.entries(wanted).filter(([, h]) => h !== undefined).sort());
  const [state, setState] = useState<{ for: string; images: PageImages } | undefined>();
  useEffect(() => {
    if (signature === "") return;
    let live = true;
    const entries = JSON.parse(signature) as Array<[string, string]>;
    void Promise.all(entries.map(async ([key, hash]) => [key, await load(engine, hash)] as const)).then((got) => {
      if (!live) return;
      const paths: Record<string, string> = {};
      const files = new Map<string, ImageFile>();
      for (const [key, l] of got) {
        if (!l) continue; // not stored: the page prints nothing there
        paths[key] = l.path;
        files.set(l.path, { path: l.path, bytes: new Uint8Array(l.bytes) });
      }
      setState({ for: signature, images: { paths, files: [...files.values()], ready: true } });
    });
    return () => {
      live = false;
    };
  }, [engine, signature]);
  return state?.images ?? { paths: {}, files: [], ready: false };
}

/** An object URL for an image asset, while mounted (a thumbnail). */
export function useAssetUrl(hash: string | undefined): string | undefined {
  const engine = useEngine();
  const [url, setUrl] = useState<string | undefined>();
  useEffect(() => {
    if (!hash) {
      setUrl(undefined);
      return;
    }
    let made: string | undefined;
    let live = true;
    void load(engine, hash).then((l) => {
      if (!live || !l) return;
      made = URL.createObjectURL(new Blob([l.bytes as BlobPart], { type: l.mediaType }));
      setUrl(made);
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [engine, hash]);
  return url;
}

/**
 * Picking an image file and storing it: `pick()` opens the file dialog; once
 * a file is chosen, prepared (`prepareImage`) and stored by hash,
 * `onPicked` receives the hash. A refused file is said in `problem`, with
 * what to do. `input` is the (hidden) file input to render.
 */
export function useImagePicker(onPicked: (hash: string) => void): { input: ReactNode; pick: () => void; problem: string | undefined; busy: boolean } {
  const run = useCommand();
  const ref = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const chosen = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const image = await prepareImage(file);
      if (!image.ok) return setProblem(image.message);
      const stored = await run({ type: "putAsset", asset: { mediaType: image.mediaType, originalName: image.name, bytes: image.bytes } });
      if (!stored.ok) return setProblem(`${file.name} could not be stored: ${stored.error.message}. Try again.`);
      onPicked(stored.value as string);
    } finally {
      setBusy(false);
      if (ref.current) ref.current.value = "";
    }
  };
  const input = (
    <input
      ref={ref}
      type="file"
      hidden
      accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.png,.jpg,.jpeg,.gif,.webp,.svg"
      onChange={(e) => void chosen(e.target.files?.[0])}
    />
  );
  const pick = () => {
    setProblem(undefined);
    ref.current?.click();
  };
  return { input, pick, problem, busy };
}

/**
 * An image control: its thumbnail, "Choose…" or "Replace…", and "Remove"
 * where removing makes sense. The file is prepared (`prepareImage`) and
 * stored by hash; `onChosen` receives the hash, to name it in one command
 * (one undo step). A refusal says why and what to do, under the control.
 */
export function ImageChooser({
  hash,
  what,
  onChosen,
  onRemove,
  removeLabel,
  disabled,
}: {
  hash: string | undefined;
  /** What the image is, for the buttons' names: "logo", "signature", "picture". */
  what: string;
  onChosen: (hash: string) => void;
  onRemove?: () => void;
  removeLabel?: string;
  disabled?: boolean;
}) {
  const { input, pick, problem, busy } = useImagePicker(onChosen);
  const url = useAssetUrl(hash);
  const name = what.charAt(0).toUpperCase() + what.slice(1);
  return (
    <div className="image-chooser">
      <div className="image-thumb">{url ? <img src={url} alt={`${name} as it is now`} /> : <span>None</span>}</div>
      <div className="image-actions">
        <button
          type="button"
          className="btn btn-small"
          disabled={disabled || busy}
          onClick={pick}
        >
          {busy ? "Adding…" : hash ? `Replace ${what}…` : `Choose ${what}…`}
        </button>
        {hash && onRemove ? (
          <button type="button" className="btn btn-small btn-quiet" disabled={disabled || busy} onClick={onRemove}>
            {removeLabel ?? `Remove ${what}`}
          </button>
        ) : null}
        {input}
      </div>
      {problem ? (
        <p className="side-problem" role="alert">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
