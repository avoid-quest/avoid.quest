import { PrivateError } from "@avoid.quest/error";

export type FileAudioMetadata = {
  fileName: string;
  displayName: string;
  duration: number;
  fileSize: number;
  mimeType: string;
  objectUrl: string;
};

const ACCEPTED_AUDIO_TYPES = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/ogg",
  "audio/vorbis",
  "audio/flac",
  "audio/x-flac",
  "audio/aac",
  "audio/mp4",
  "audio/x-m4a",
  "audio/webm",
  "audio/opus",
]);

const ACCEPTED_AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".ogg",
  ".flac",
  ".aac",
  ".m4a",
  ".webm",
  ".opus",
  ".wma",
]);

export function isAudioFile(file: File): boolean {
  if (ACCEPTED_AUDIO_TYPES.has(file.type)) {
    return true;
  }
  const ext = `.${file.name.split(".").pop()?.toLowerCase()}`;
  return ACCEPTED_AUDIO_EXTENSIONS.has(ext);
}

const FILE_EXTENSION_RE = /\.[^.]+$/u;
const SEPARATOR_RE = /[_-]+/gu;

function getDisplayName(fileName: string): string {
  return fileName
    .replace(FILE_EXTENSION_RE, "")
    .replaceAll(SEPARATOR_RE, " ")
    .trim();
}

export function extractFileMetadata(file: File): Promise<FileAudioMetadata> {
  // oxlint-disable-next-line promise/avoid-new -- an audio element tells by events
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const audio = new Audio();

    const cleanup = () => {
      audio.removeEventListener("loadedmetadata", onLoaded);
      audio.removeEventListener("error", onError);
      audio.src = "";
    };

    const onLoaded = () => {
      const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
      cleanup();
      resolve({
        displayName: getDisplayName(file.name),
        duration,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || "audio/unknown",
        objectUrl,
      });
    };

    const onError = () => {
      cleanup();
      URL.revokeObjectURL(objectUrl);
      reject(new PrivateError(`Failed to load audio file: ${file.name}`));
    };

    audio.addEventListener("loadedmetadata", onLoaded);
    audio.addEventListener("error", onError);
    audio.preload = "metadata";
    audio.src = objectUrl;
  });
}

export function revokeFileObjectUrl(url: string): void {
  if (url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}
