import { useRef, useState } from "react";

import { isAudioFile } from "@/lib/audio/file-metadata";

const hasFiles = ({ dataTransfer }: React.DragEvent) =>
  dataTransfer.types.includes("Files");

const onDragOver = (event: React.DragEvent) => {
  if (!hasFiles(event)) {
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
};

/** A place that takes an audio file from outside the page. `isOver` while one is held above it. */
export function useFileDrop(onFile: (file: File) => void) {
  const [isOver, setIsOver] = useState(false);
  // Moving from one element inside to another enters the one before it leaves the other.
  const depth = useRef(0);

  const onDragEnter = (event: React.DragEvent) => {
    if (!hasFiles(event)) {
      return;
    }
    event.preventDefault();
    depth.current += 1;
    setIsOver(true);
  };

  const onDragLeave = (event: React.DragEvent) => {
    if (!hasFiles(event)) {
      return;
    }
    event.preventDefault();
    depth.current -= 1;
    if (depth.current <= 0) {
      depth.current = 0;
      setIsOver(false);
    }
  };

  const onDrop = (event: React.DragEvent) => {
    event.preventDefault();
    depth.current = 0;
    setIsOver(false);
    const [file] = event.dataTransfer.files;
    if (file && isAudioFile(file)) {
      onFile(file);
    }
  };

  return { isOver, zone: { onDragEnter, onDragLeave, onDragOver, onDrop } };
}
