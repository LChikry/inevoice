import { useEffect, useRef, useState } from "react";
import { useImportFiles } from "./useImportFiles";

/** Whole-window drag-and-drop import of .json / .jsonl backups. */
export function ImportDropZone() {
  const [dragging, setDragging] = useState(false);
  const importFiles = useImportFiles();

  // The drop handler is attached once, but `importFiles` is recreated per
  // render; a ref keeps the listener current without re-binding it.
  const importRef = useRef(importFiles);
  importRef.current = importFiles;

  useEffect(() => {
    let depth = 0;

    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");

    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onLeave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      // No reload afterwards: the data module invalidates what the import
      // touched, so every open view re-reads it on its own (F7).
      void importRef.current(Array.from(e.dataTransfer?.files ?? []));
    };

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  if (!dragging) return null;
  return (
    <div className="drop-overlay">
      <div className="drop-card">Drop a .json or .jsonl backup to import</div>
    </div>
  );
}
