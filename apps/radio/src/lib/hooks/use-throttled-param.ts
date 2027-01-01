import { useThrottledCallback } from "@tanstack/react-pacer";

export function useThrottledParam<T>(setter: (value: T) => void, wait = 32) {
  return useThrottledCallback(setter, { leading: true, trailing: true, wait });
}
