import { QueueRef } from '../contracts/queues';

/** What a timer holds: when it goes off, the queue of the service it wakes, and the message it puts there */
export interface TimerEntry {
  at: Date;
  queue: QueueRef;
  body: unknown;
}

/**
 * Where the timers are kept, addressed by key (create or replace, read, delete: O(1)). In AWS it is EventBridge Scheduler
 * (`SchedulerTimerStore`); in local development the emulator has no Scheduler, so it is Redis (`RedisTimerStore`).
 *
 * `Timers` is the only code that uses a store, and it has already checked the key, the queue and the size.
 */
export abstract class TimerStore {
  /** Creates the timer, or replaces the one with that key */
  abstract set(key: string, entry: TimerEntry): Promise<void>;
  abstract get(key: string): Promise<TimerEntry | null>;
  /** Deletes the timer; one that does not exist (it already went off, or never was) is not an error */
  abstract cancel(key: string): Promise<void>;
}
