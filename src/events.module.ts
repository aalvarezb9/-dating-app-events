import { Module, Global } from '@nestjs/common';
import { EventPublisher } from './services/event-publisher.service';
import { QueueSender } from './messaging/queue-sender';
import { RedisTimerStore } from './messaging/redis-timer-store';
import { SchedulerTimerStore } from './messaging/scheduler-timer-store';
import { TimerStore } from './messaging/timer-store';
import { Timers } from './messaging/timers';
import { SharedConfigService } from './config/env.config';
import { ScheduleQueueClient } from './clients/schedule-queue.client';
import { SharedConfigModule } from './config/shared-config.module';

/**
 * Global Events Module for Dating App
 * Provides everything a service needs to emit: `EventPublisher` (facts on its SNS topic), `QueueSender` (its own queues)
 * and the client of the service whose queues it sends to (`ScheduleQueueClient`; `NotificationClient` is in `NotificationsModule`).
 *
 * Uses SharedConfigModule for environment configuration.
 *
 * @example
 * ```typescript
 * // In app.module.ts
 * @Module({
 *   imports: [
 *     SharedConfigModule,
 *     EventsModule,
 *     ...
 *   ],
 * })
 * export class AppModule {}
 * ```
 */
@Global()
@Module({
  imports: [SharedConfigModule],
  providers: [
    EventPublisher,
    QueueSender,
    ScheduleQueueClient,
    // The timers: Scheduler in AWS, Redis against the emulator (it has no Scheduler)
    {
      provide: TimerStore,
      inject: [SharedConfigService, QueueSender],
      useFactory: (config: SharedConfigService, sender: QueueSender): TimerStore =>
        config.messaging.endpoint ? new RedisTimerStore(config, sender) : new SchedulerTimerStore(config),
    },
    Timers,
  ],
  exports: [EventPublisher, QueueSender, ScheduleQueueClient, Timers],
})
export class EventsModule {}
