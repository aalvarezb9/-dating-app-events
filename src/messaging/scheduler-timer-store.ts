import { Injectable } from '@nestjs/common';
import {
  ConflictException,
  CreateScheduleCommand,
  DeleteScheduleCommand,
  GetScheduleCommand,
  ResourceNotFoundException,
  SchedulerClient,
  UpdateScheduleCommand,
} from '@aws-sdk/client-scheduler';
import { SharedConfigService } from '../config/env.config';
import { QueueRef } from '../contracts/queues';
import { createSchedulerClient } from './aws-clients';
import { queueArn, splitQueueRef, timersName, timersRoleArn } from './names';
import { TimerEntry, TimerStore } from './timer-store';

/** `at(2030-06-20T15:00:00)`: a one-time schedule, in UTC and to the second */
const AT = /^at\((\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})\)$/;

/**
 * The timers in AWS: one EventBridge Scheduler one-time schedule per key, in the group of the service (`<ns>-timers-<stage>`).
 * The name of the schedule IS the key, so reading, replacing and deleting a timer is one call whatever the number of timers.
 *
 * When it goes off Scheduler puts the body, as it is, in the SQS queue (the role `<ns>-timers-<stage>`, see `timerResources`), retries
 * if the queue refuses it, and deletes the schedule (`ActionAfterCompletion: DELETE`).
 */
@Injectable()
export class SchedulerTimerStore extends TimerStore {
  private schedulerClient?: SchedulerClient;

  constructor(private readonly config: SharedConfigService) {
    super();
  }

  async set(key: string, entry: TimerEntry): Promise<void> {
    const input = {
      Name: key,
      GroupName: this.group,
      ScheduleExpression: `at(${entry.at.toISOString().slice(0, 19)})`,
      ScheduleExpressionTimezone: 'UTC',
      FlexibleTimeWindow: { Mode: 'OFF' as const },
      ActionAfterCompletion: 'DELETE' as const,
      Target: {
        Arn: this.arnOf(entry.queue),
        RoleArn: timersRoleArn(this.config.messaging, this.config.messaging.namespace),
        Input: JSON.stringify(entry.body),
        RetryPolicy: { MaximumRetryAttempts: 10, MaximumEventAgeInSeconds: 86_400 },
      },
    };
    try {
      await this.client().send(new CreateScheduleCommand(input));
    } catch (error) {
      // The key is taken: this is a replacement
      if (!(error instanceof ConflictException)) throw error;
      await this.client().send(new UpdateScheduleCommand(input));
    }
  }

  async get(key: string): Promise<TimerEntry | null> {
    try {
      const schedule = await this.client().send(new GetScheduleCommand({ Name: key, GroupName: this.group }));
      const at = AT.exec(schedule.ScheduleExpression ?? '')?.[1];
      if (!at || !schedule.Target?.Arn) return null;
      return { at: new Date(`${at}Z`), queue: this.refOf(schedule.Target.Arn), body: JSON.parse(schedule.Target.Input ?? 'null') };
    } catch (error) {
      if (error instanceof ResourceNotFoundException) return null;
      throw error;
    }
  }

  async cancel(key: string): Promise<void> {
    try {
      await this.client().send(new DeleteScheduleCommand({ Name: key, GroupName: this.group }));
    } catch (error) {
      if (!(error instanceof ResourceNotFoundException)) throw error;
    }
  }

  private get group(): string {
    return timersName(this.config.messaging.namespace, this.config.messaging.stage);
  }

  private arnOf(queue: QueueRef): string {
    const { namespace, queue: name } = splitQueueRef(queue);
    return queueArn(this.config.messaging, namespace, name);
  }

  /** `arn:aws:sqs:<region>:<account>:sch-reservationExpiry-dev` back to `sch.reservationExpiry` */
  private refOf(arn: string): QueueRef {
    const name = arn.slice(arn.lastIndexOf(':') + 1).replace(new RegExp(`-${this.config.messaging.stage}$`), '');
    const dash = name.indexOf('-');
    return `${name.slice(0, dash)}.${name.slice(dash + 1)}` as QueueRef;
  }

  private client(): SchedulerClient {
    this.schedulerClient ??= createSchedulerClient(this.config.messaging);
    return this.schedulerClient;
  }
}
