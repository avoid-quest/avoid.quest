import {
  type AudioQueue,
  createAudioQueue,
  type QueueEntry,
} from "@avoid.quest/audio/queue";
import { Effect } from "effect";

export type QueueTrack = {
  title: string;
  artist: string;
  url: string;
  streamUrl: string;
  duration?: number;
  platform: string;
  thumbnail?: string;
  requestedBy: string;
  isLiveStream: boolean;
};

let nextEntryId = 0;

function toQueueEntry(track: QueueTrack): QueueEntry<QueueTrack> {
  nextEntryId += 1;
  return {
    durationSeconds: track.duration,
    id: `track-${nextEntryId}`,
    meta: track,
    title: track.title,
    url: track.streamUrl,
  };
}

function activeEntries(
  queue: AudioQueue<QueueTrack>
): readonly QueueEntry<QueueTrack>[] {
  const state = Effect.runSync(queue.getState);
  if (state.cursor < 0) {
    return [];
  }
  return state.entries.slice(state.cursor);
}

export class TrackQueue {
  private readonly queue: AudioQueue<QueueTrack> = Effect.runSync(
    createAudioQueue<QueueTrack>()
  );

  /** Currently playing track (first active entry in queue). */
  get current(): QueueTrack | null {
    return Effect.runSync(this.queue.currentEntry)?.meta ?? null;
  }

  get length(): number {
    return activeEntries(this.queue).length;
  }

  get items(): readonly QueueTrack[] {
    return activeEntries(this.queue).flatMap((entry) =>
      entry.meta ? [entry.meta] : []
    );
  }

  get isEmpty(): boolean {
    return this.length === 0;
  }

  /** Replace entire queue. */
  replace(tracks: QueueTrack[]): void {
    Effect.runSync(
      this.queue.load(tracks.map(toQueueEntry), "replace").pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            console.error("[TrackQueue] Failed to replace queue:", error);
          })
        )
      )
    );
  }

  /** Add track to end of queue. */
  add(track: QueueTrack): void {
    Effect.runSync(
      this.queue.enqueue([toQueueEntry(track)], "end").pipe(Effect.ignore)
    );
  }

  /** Advance past the current track and return the new current track. */
  next(): QueueTrack | null {
    const advanced = Effect.runSync(
      this.queue.next().pipe(Effect.catch(() => Effect.succeed(undefined)))
    );
    if (!advanced) {
      this.clear();
      return null;
    }
    return advanced.meta ?? null;
  }

  remove(index: number): QueueTrack | null {
    const active = activeEntries(this.queue);
    const target = active[index];
    if (!target) {
      return null;
    }
    const removed = Effect.runSync(
      this.queue
        .remove([target.id])
        .pipe(Effect.catch(() => Effect.succeed(undefined)))
    );
    return removed?.removed[0]?.meta ?? null;
  }

  clear(): void {
    Effect.runSync(this.queue.load([], "replace").pipe(Effect.ignore));
  }
}
