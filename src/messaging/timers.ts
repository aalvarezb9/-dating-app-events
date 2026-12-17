import { Injectable, Logger } from '@nestjs/common';
import { SharedConfigService } from '../config/env.config';
import { QUEUES, QueueRef, QueueSpec } from '../contracts/queues';
import { MAX_MESSAGE_BYTES } from './aws-clients';
import { QueueSender } from './queue-sender';
import { TimerEntry, TimerStore } from './timer-store';

/** Letters, digits, `.`, `_` and `-`, up to 64: what a name of an EventBridge schedule accepts */
const KEY = /^[A-Za-z0-9._-]{1,64}$/;

export interface TimerSpec {
  /** When it goes off (to the second). A moment that already passed sends the message at once. */
  at: Date;
  /** The queue of THIS service that the timer wakes (`sch.reminders`): the one that consumes the message */
  queue: QueueRef;
  /** The message that goes into the queue, as `QueueSender` would send it */
  body: unknown;
}

/**
 * Something to do LATER, by key: "put this message in this queue at that time". It is for any wait that SQS cannot hold (a message waits 15
 * minutes at most): a reminder a day before an appointment, the end of a trial, the end of a grace period.
 *
 * - The key is the identity of the timer: `appointment-reminder.<appointmentId>`. Setting a key that exists REPLACES the timer (move an
 *   appointment: set the key again); `get` and `cancel` take the same key. All three are O(1) however many timers there are.
 * - It does not keep the state of anything: the message it delivers is a hint ("look at appointment X"). The consumer reads the current
 *   state and decides, so a timer that was not cancelled in time does no harm.
 * - Timers are a service's own: a timer wakes a queue of the service that sets it (like `QueueSender.send`).
 *
 * In AWS it is EventBridge Scheduler; locally, Redis (see `TimerStore`). The infrastructure of a service that uses it is `timerResources`.
 */
@Injectable()
export class Timers {
  private readonly logger = new Logger(Timers.name);

  constructor(
    private readonly store: TimerStore,
    private readonly sender: QueueSender,
    private readonly config: SharedConfigService,
  ) {}

  /** Creates the timer, or replaces the one with that key */
  async set(key: string, spec: TimerSpec): Promise<void> {
    this.checkKey(key);
    const queue: QueueSpec = QUEUES[spec.queue];
    if (queue.owner !== this.config.serviceNamespace) {
      throw new Error(`The queue ${spec.queue} belongs to "${queue.owner}", not to this service ("${this.config.serviceNamespace}"): a timer wakes a queue of its own service`);
    }
    if (queue.fifo) {
      throw new Error(`The queue ${spec.queue} is FIFO: a timer cannot give the group and the deduplication id it needs`);
    }
    if (Number.isNaN(spec.at.getTime())) {
      throw new Error(`Timer ${key}: invalid time`);
    }
    if (Buffer.byteLength(JSON.stringify(spec.body)) > MAX_MESSAGE_BYTES) {
      throw new Error(`Timer ${key}: the message for ${spec.queue} is too large`);
    }

    // The moment is now (or was): no schedule can be made in the past, and waiting is over, so the message goes now and the old timer of the key goes
    if (spec.at.getTime() <= Date.now() + 1_000) {
      await this.store.cancel(key);
      await this.sender.send(spec.queue, spec.body);
      this.logger.debug(`Timer ${key} was already due: sent to ${spec.queue}`);
      return;
    }
    await this.store.set(key, { at: spec.at, queue: spec.queue, body: spec.body });
    this.logger.debug(`Timer ${key} set for ${spec.at.toISOString()} -> ${spec.queue}`);
  }

  /** The timer of the key, or null when there is none (never set, cancelled, or already gone off) */
  async get(key: string): Promise<TimerEntry | null> {
    this.checkKey(key);
    return this.store.get(key);
  }

  /** Deletes the timer; one that does not exist is not an error */
  async cancel(key: string): Promise<void> {
    this.checkKey(key);
    await this.store.cancel(key);
  }

  private checkKey(key: string): void {
    if (!KEY.test(key)) {
      throw new Error(`Invalid timer key "${key}": letters, digits, ".", "_" and "-", up to 64 characters`);
    }
  }
}
