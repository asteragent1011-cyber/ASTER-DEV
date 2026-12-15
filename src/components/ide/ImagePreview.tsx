// A picture opened in the editor: fitted to the pane, or at its real size
// with scrolling. The checkerboard shows through transparent areas.
import { useState } from "react";
import { FileWarning, Maximize2, Minimize2 } from "lucide-react";

import { cn } from "@/lib/cn";
import { formatFileSize } from "@/lib/ide/workbench";

const CHECKERBOARD = {
  backgroundImage: "repeating-conic-gradient(rgb(128 128 128 / 0.22) 0% 25%, transparent 0% 50%)",
  backgroundSize: "16px 16px",
};

/** `src` changes when the file does, so callers key this by it. */
export function ImagePreview({ src, name, size }: { src: string; name: string; size: number }) {
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [actualSize, setActualSize] = useState(false);

  if (failed) {
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-[12.5px] text-ink-tertiary">
        <FileWarning size={18} />
        This image could not be shown. It may be damaged or still being written.
      </div>
    );
  }
  return (
    <div className="absolute inset-0 flex flex-col" data-testid="ide-image">
      <div className={cn("min-h-0 flex-1 p-4", actualSize ? "overflow-auto" : "flex items-center justify-center overflow-hidden")}>
        <img
          src={src}
          alt={name}
          draggable={false}
          onLoad={(event) => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          onError={() => setFailed(true)}
          style={CHECKERBOARD}
          className={actualSize ? "mx-auto block max-w-none" : "max-h-full max-w-full object-contain"}
        />
      </div>
      <div className="flex h-7 shrink-0 items-center gap-3 border-t border-hairline/40 px-3 text-[11.5px] text-ink-tertiary">
        {natural && <span>{natural.width} × {natural.height}</span>}
        <span>{formatFileSize(size)}</span>
        <button
          type="button"
          aria-pressed={actualSize}
          onClick={() => setActualSize((on) => !on)}
          className="ml-auto flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 hover:bg-raised hover:text-ink"
        >
          {actualSize ? <Minimize2 size={11} /> : <Maximize2 size={11} />} {actualSize ? "Fit to pane" : "Actual size"}
        </button>
      </div>
    </div>
  );
}
