import { captureError } from "@avoid.quest/error";
import {
  appendEffectToTree,
  audibleSidechainIds,
  findEffectInTree,
  isEffectContainer,
  normalizeEffectTree,
  removeEffectFromTree,
  reorderEffectTreeChain,
  updateEffectInTree,
} from "@avoid.quest/media/opendaw";

import type { EffectsFallbackCause } from "@/lib/audio/dsp/effects/effects-fallback";
import type { EffectConfig } from "@/lib/audio/dsp/effects/types";
import { AudioManager } from "@/lib/audio/manager/audio-manager";
import { getPlaybackSessionPersistence } from "@/lib/collections/node-session-persistence";
import {
  getPlaybackChannel,
  getPlaybackSession,
  setPlaybackSessionTempo,
} from "@/lib/collections/playback-sessions";
import type { PlaybackSessionId } from "@/lib/collections/playback-sessions";

export type ChannelEffectsRef = {
  sessionId: PlaybackSessionId;
  channelId: string;
};

export type ChannelEffectsChange =
  | { type: "add"; effect: EffectConfig; chainId?: string }
  | { type: "update"; effectId: string; patch: Partial<EffectConfig> }
  | {
      type: "update-chain";
      effectId: string;
      chainId: string;
      patch: { gain?: number; pan?: number };
    }
  | { type: "remove"; effectId: string }
  | { type: "reorder"; effectIds: string[]; chainId?: string }
  | { type: "replace"; tree: readonly EffectConfig[] }
  | { type: "set-dry-wet"; value: number };

export type DesiredEffectsState = {
  tree: readonly EffectConfig[];
  dryWet: number;
  tempo: number;
  sidechainSoundId: string | null;
};

export type EffectsRuntimeOutcome = {
  backend: "bypass" | "compatibility" | "official" | null;
  ready: boolean;
  status: "failed" | "inactive" | "ready" | "superseded";
  error?: Error;
  /** Why it runs on the compatibility engine, while it does. */
  fallback?: EffectsFallbackCause;
};

export type ChannelEffectsResult = {
  desired: DesiredEffectsState;
  runtime: EffectsRuntimeOutcome;
};

export type ChannelEffects = {
  bind: (
    ref: ChannelEffectsRef,
    soundId: string
  ) => Promise<ChannelEffectsResult>;
  change: (
    ref: ChannelEffectsRef,
    change: ChannelEffectsChange
  ) => Promise<ChannelEffectsResult>;
  setTempo: (
    sessionId: PlaybackSessionId,
    bpm: number
  ) => Promise<ChannelEffectsResult[]>;
  unbind: (ref: ChannelEffectsRef) => void;
};

type EffectsRuntime = {
  reconcile: (
    soundId: string,
    desired: DesiredEffectsState
  ) => Promise<EffectsRuntimeOutcome>;
};

type ChannelEffectsOptions = {
  runtime?: EffectsRuntime;
};

const inactiveOutcome = (): EffectsRuntimeOutcome => ({
  backend: null,
  ready: false,
  status: "inactive",
});

const refKey = ({ sessionId, channelId }: ChannelEffectsRef): string =>
  `${sessionId}:${channelId}`;

/** The channel an enabled, audible effect keys from, if any. */
export function findSidechainChannelId(
  tree: readonly EffectConfig[]
): string | null {
  return audibleSidechainIds(tree)[0] ?? null;
}

/**
 * The tree with each key's channel replaced by the sound it plays on, so the
 * runtime binds each keyed effect by sound id; a key whose channel has no
 * sound keys nothing.
 */
function keyedFromSounds(
  tree: readonly EffectConfig[],
  soundOf: (channelId: string) => string | undefined
): EffectConfig[] {
  return tree.map((effect) => {
    const { sidechain, ...rest } = effect;
    const soundId = sidechain && soundOf(sidechain.channelId);
    const keyed = (
      soundId ? { ...rest, sidechain: { channelId: soundId } } : rest
    ) as EffectConfig;
    return isEffectContainer(keyed)
      ? ({
          ...keyed,
          chains: keyed.chains.map((chain) => ({
            ...chain,
            effects: keyedFromSounds(chain.effects, soundOf),
          })),
        } as EffectConfig)
      : keyed;
  });
}

/** The tree with `change` made to it. A change of an effect that isn't there leaves it as it is. */
export function changeEffectTree(
  tree: EffectConfig[],
  change: Exclude<ChannelEffectsChange, { type: "set-dry-wet" }>
): EffectConfig[] {
  switch (change.type) {
    case "add": {
      return appendEffectToTree(tree, change.effect, change.chainId ?? null);
    }
    case "update": {
      return findEffectInTree(tree, change.effectId)
        ? normalizeEffectTree(
            updateEffectInTree(
              tree,
              change.effectId,
              (effect) => ({ ...effect, ...change.patch }) as EffectConfig
            )
          )
        : tree;
    }
    case "update-chain": {
      const effect = findEffectInTree(tree, change.effectId);
      if (!(effect && isEffectContainer(effect))) {
        return tree;
      }
      const { gain, pan } = change.patch;
      return normalizeEffectTree(
        updateEffectInTree(tree, change.effectId, () => ({
          ...effect,
          chains: effect.chains.map((chain) =>
            chain.id === change.chainId
              ? {
                  ...chain,
                  gain:
                    gain === undefined
                      ? chain.gain
                      : Math.max(0, Math.min(4, gain)),
                  pan:
                    pan === undefined
                      ? chain.pan
                      : Math.max(-1, Math.min(1, pan)),
                }
              : chain
          ),
        }))
      );
    }
    case "remove": {
      return removeEffectFromTree(tree, change.effectId);
    }
    case "reorder": {
      return reorderEffectTreeChain(
        tree,
        change.effectIds,
        change.chainId ?? null
      );
    }
    case "replace": {
      return normalizeEffectTree(change.tree);
    }
    default: {
      return change satisfies never;
    }
  }
}

export function createChannelEffects({
  runtime,
}: ChannelEffectsOptions = {}): ChannelEffects {
  const bindings = new Map<string, string>();
  const selectedRuntime: EffectsRuntime =
    runtime ??
    ({
      reconcile: (soundId, desired) =>
        AudioManager.getInstance().reconcileEffects(soundId, desired),
    } satisfies EffectsRuntime);

  const desiredState = (ref: ChannelEffectsRef): DesiredEffectsState => {
    const channel = getPlaybackChannel(ref.sessionId, ref.channelId);
    if (!channel) {
      throw new Error(
        `Playback channel not found: ${ref.sessionId}/${ref.channelId}`
      );
    }
    // Each keyed effect names the sound its channel is bound to now.
    const tree = keyedFromSounds(normalizeEffectTree(channel.effects), (id) =>
      bindings.get(refKey({ ...ref, channelId: id }))
    );
    return {
      dryWet: Math.max(0, Math.min(1, channel.effectsDryWet)),
      sidechainSoundId: findSidechainChannelId(tree),
      tempo: getPlaybackSession(ref.sessionId)?.tempo ?? 120,
      tree,
    };
  };

  const reconcile = async (
    ref: ChannelEffectsRef
  ): Promise<ChannelEffectsResult> => {
    const desired = desiredState(ref);
    const soundId = bindings.get(refKey(ref));
    return {
      desired,
      runtime: soundId
        ? await selectedRuntime.reconcile(soundId, desired)
        : inactiveOutcome(),
    };
  };

  const reconcileBound = async (
    except?: ChannelEffectsRef
  ): Promise<ChannelEffectsResult[]> => {
    const excludedKey = except ? refKey(except) : null;
    return await Promise.all(
      [...bindings.keys()]
        .filter((key) => key !== excludedKey)
        .map((key) => {
          const separator = key.indexOf(":");
          return reconcile({
            channelId: key.slice(separator + 1),
            sessionId: key.slice(0, separator) as PlaybackSessionId,
          });
        })
    );
  };

  return {
    async bind(ref, soundId) {
      bindings.set(refKey(ref), soundId);
      const result = await reconcile(ref);
      await reconcileBound(ref);
      return result;
    },
    change(ref, change) {
      let reconciliation: Promise<ChannelEffectsResult> | undefined;
      getPlaybackSessionPersistence(ref.sessionId).update(
        (session) => {
          const draft = session.channels.find(
            (channel) => channel.id === ref.channelId
          );
          if (!draft) {
            return;
          }
          if (change.type === "set-dry-wet") {
            draft.effectsDryWet = Math.max(0, Math.min(1, change.value));
          } else {
            draft.effects = changeEffectTree(draft.effects, change);
          }
        },
        () => {
          reconciliation = reconcile(ref);
          // A rollback also reconciles, without an action awaiting that retry.
          reconciliation.catch((error: unknown) =>
            captureError(error, {
              operation: "reconcileChannelEffects",
              surface: "ui",
            })
          );
        }
      );
      return reconciliation ?? reconcile(ref);
    },
    async setTempo(sessionId, bpm) {
      setPlaybackSessionTempo(sessionId, bpm);
      return await Promise.all(
        [...bindings.keys()]
          .filter((key) => key.startsWith(`${sessionId}:`))
          .map((key) =>
            reconcile({
              channelId: key.slice(sessionId.length + 1),
              sessionId,
            })
          )
      );
    },
    unbind(ref) {
      bindings.delete(refKey(ref));
      reconcileBound().catch((error: unknown) =>
        captureError(error, { operation: "rebindSidechains", surface: "ui" })
      );
    },
  };
}

export const channelEffects = createChannelEffects();
