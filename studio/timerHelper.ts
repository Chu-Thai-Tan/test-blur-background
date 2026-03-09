export type TimerData = {
  callbackId: number;
};

export type TimerWorker = {
  setTimeout(callback: () => void, timeoutMs?: number): number;
  clearTimeout(callbackId: number): void;
  terminate(): void;
};

export const createTimerWorker: () => TimerWorker = () => null as any;
