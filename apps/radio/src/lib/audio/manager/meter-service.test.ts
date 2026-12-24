import { describe, expect, mock, test } from "bun:test";

import { MeterService } from "./meter-service";
import type { Measure, MeterLevel } from "./meter-service";

/** Peaks, with half of each as the loudness. */
const level = (left: number, right: number): MeterLevel => ({
  leftPeak: left,
  leftRms: left / 2,
  rightPeak: right,
  rightRms: right / 2,
});

const node = (name: string) => ({ name }) as unknown as AudioNode;

/** Each meter that was started, with what it hears, and whether it still runs. */
function createHarness() {
  const meters: {
    hear: (heard: MeterLevel) => void;
    runs: boolean;
    source: AudioNode;
  }[] = [];
  const measure: Measure = (source, hear) => {
    const meter = { hear, runs: true, source };
    meters.push(meter);
    return () => {
      meter.runs = false;
    };
  };
  return { meters, service: new MeterService(measure) };
}

describe("MeterService", () => {
  test("measures a sound only while somebody watches, whichever comes first", () => {
    const { meters, service } = createHarness();
    const source = node("fader");
    service.setSoundSource("deck-a", source);
    expect(meters).toHaveLength(0);

    const heard = mock((_level: MeterLevel) => undefined);
    const stop = service.subscribeMeter("deck-a", heard);
    expect(meters).toMatchObject([{ runs: true, source }]);
    meters[0]?.hear(level(0.25, 0.5));
    expect(heard).toHaveBeenLastCalledWith(level(0.25, 0.5));
    stop();
    expect(meters).toMatchObject([{ runs: false }]);

    service.subscribeMeter("deck-b", heard);
    expect(meters).toHaveLength(1);
    service.setSoundSource("deck-b", source);
    expect(meters[1]).toMatchObject({ runs: true, source });
  });

  test("two who watch one sound share its meter until the last one goes", () => {
    const { meters, service } = createHarness();
    service.setSoundSource("deck-a", node("fader"));
    const first = mock((_level: MeterLevel) => undefined);
    const second = mock((_level: MeterLevel) => undefined);
    const stopFirst = service.subscribeMeter("deck-a", first);
    const stopSecond = service.subscribeMeter("deck-a", second);
    expect(meters).toHaveLength(1);
    expect(service.getDiagnostics()).toEqual({
      activeMeters: 1,
      listenerCount: 2,
    });

    stopFirst();
    meters[0]?.hear(level(0.2, 0.4));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    stopSecond();
    expect(meters).toMatchObject([{ runs: false }]);
    expect(service.getDiagnostics()).toEqual({
      activeMeters: 0,
      listenerCount: 0,
    });
  });

  test("goes on with a sound that comes back, and is silent in between", () => {
    const { meters, service } = createHarness();
    const heard = mock((_level: MeterLevel) => undefined);
    service.setSoundSource("deck-a", node("first"));
    service.subscribeMeter("deck-a", heard);
    service.clearSoundSource("deck-a");
    expect(meters).toMatchObject([{ runs: false }]);
    expect(heard).toHaveBeenLastCalledWith(level(0, 0));

    const second = node("second");
    service.setSoundSource("deck-a", second);
    const third = node("third");
    service.setSoundSource("deck-a", third);
    expect(meters).toMatchObject([
      { runs: false },
      { runs: false, source: second },
      { runs: true, source: third },
    ]);
  });

  test("the master has a meter of its own, and clear stops them all", () => {
    const { meters, service } = createHarness();
    const master = mock((_level: MeterLevel) => undefined);
    const deck = mock((_level: MeterLevel) => undefined);
    service.subscribeMasterMeter(master);
    service.subscribeMeter("deck-a", deck);
    service.setMasterSource(node("out"));
    service.setSoundSource("deck-a", node("fader"));
    meters[0]?.hear(level(0.5, 0.25));
    expect(master).toHaveBeenCalledWith(level(0.5, 0.25));
    expect(deck).not.toHaveBeenCalled();

    service.clear();
    expect(meters).toMatchObject([{ runs: false }, { runs: false }]);
    expect(service.getDiagnostics()).toEqual({
      activeMeters: 0,
      listenerCount: 0,
    });
  });
});
