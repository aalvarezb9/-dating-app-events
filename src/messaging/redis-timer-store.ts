import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createClient } from '@keyv/redis';
import { SharedConfigService } from '../config/env.config';
import { redisUrl } from '../config/connections';
import { QueueRef } from '../contracts/queues';
import { QueueSender } from './queue-sender';
import { TimerEntry, TimerStore } from './timer-store';

/** How often the local poller looks for timers that are due */
const POLL_MS = 1_000;
/** Timers taken in one look */
const BATCH = 50;
/** A timer whose queue refused the message is tried again after this long */
const RETRY_MS = 2_000;

/**
 * The timers in local development, where the emulator has no EventBridge Scheduler: a Redis value per key (`timer:<ns>:<stage>:<key>`) and one
 * sorted set of the keys by the moment they are due. Reading, replacing and deleting by key are O(1); finding what is due is O(log n).
 *
 * The container that runs the queues of the service (`LOCAL_RUNNER=true`) also polls for what is due and sends it, as Scheduler does in AWS.
 * Two containers taking the same timer do not send it twice: only the one whose `ZREM` removes the key sends it.
 */
@Injectable()
export class RedisTimerStore extends TimerStore implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisTimerStore.name);
  private redis?: ReturnType<typeof createClient>;
  private connecting?: Promise<ReturnType<typeof createClient>>;
  private poller?: NodeJS.Timeout;

  constructor(
    private readonly config: SharedConfigService,
    private readonly sender: QueueSender,
  ) {
    super();
  }

  onModuleInit(): void {
    if (this.config.get('LOCAL_RUNNER') !== 'true') return;
    this.poller = setInterval(() => void this.fireDue(), POLL_MS);
    this.poller.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.poller) clearInterval(this.poller);
    await this.redis?.quit().catch(() => undefined);
  }

  async set(key: string, entry: TimerEntry): Promise<void> {
    const redis = await this.client();
    const value = JSON.stringify({ at: entry.at.toISOString(), queue: entry.queue, body: entry.body });
    await redis.multi().set(this.valueKey(key), value).zAdd(this.dueKey, { score: entry.at.getTime(), value: key }).exec();
  }

  async get(key: string): Promise<TimerEntry | null> {
    const raw = await (await this.client()).get(this.valueKey(key));
    return raw ? this.parse(raw) : null;
  }

  async cancel(key: string): Promise<void> {
    const redis = await this.client();
    await redis.multi().del(this.valueKey(key)).zRem(this.dueKey, key).exec();
  }

  /** Sends what is due. Public so that a test can run it without waiting for the poller. */
  async fireDue(now: Date = new Date()): Promise<number> {
    let fired = 0;
    try {
      const redis = await this.client();
      const keys = await redis.zRangeByScore(this.dueKey, 0, now.getTime(), { LIMIT: { offset: 0, count: BATCH } });
      for (const key of keys) {
        // Whoever removes the key from the set owns the timer
        if ((await redis.zRem(this.dueKey, key)) !== 1) continue;
        const raw = await redis.get(this.valueKey(key));
        const entry = raw ? this.parse(raw) : null;
        if (!entry) continue;
        try {
          await this.sender.send(entry.queue, entry.body);
          await redis.del(this.valueKey(key));
          fired++;
        } catch (error: any) {
          this.logger.warn(`Timer ${key}: ${entry.queue} refused it (${error?.message}); trying again`);
          await redis.zAdd(this.dueKey, { score: Date.now() + RETRY_MS, value: key });
        }
      }
    } catch (error: any) {
      this.logger.warn(`Timers: ${error?.message ?? error}`);
    }
    return fired;
  }

  private parse(raw: string): TimerEntry {
    const stored = JSON.parse(raw) as { at: string; queue: QueueRef; body: unknown };
    return { at: new Date(stored.at), queue: stored.queue, body: stored.body };
  }

  private get prefix(): string {
    const { namespace, stage } = this.config.messaging;
    return `${namespace}:${stage}`;
  }

  private get dueKey(): string {
    return `timers:due:${this.prefix}`;
  }

  private valueKey(key: string): string {
    return `timer:${this.prefix}:${key}`;
  }

  private client(): Promise<ReturnType<typeof createClient>> {
    this.connecting ??= (async () => {
      const redis = createClient({ url: redisUrl(this.config.redis) });
      redis.on('error', (error: Error) => this.logger.warn(`Redis: ${error.message}`));
      await redis.connect();
      this.redis = redis;
      return redis;
    })();
    // A failed connection is not remembered: Redis may be starting
    this.connecting.catch(() => (this.connecting = undefined));
    return this.connecting;
  }
}
