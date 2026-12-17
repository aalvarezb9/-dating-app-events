/**
 * The queues a service SENDS to directly, by logical name `<owner namespace>.<queue>`: only where an event on a topic is not
 * enough. Everything else is an event announced with `EventPublisher` and received by whoever subscribed a queue to the topic.
 *
 * - `sch.appointmentRequest`: FIFO, because two requests for the same slot must be decided in the order they arrived.
 * - `sch.reservationExpiry`: a message held back (SQS `DelaySeconds`) until the payment window of a reservation ends; SNS cannot delay.
 * - `sch.appointmentReminder`: woken by a timer (`Timers`, key `appointment-reminder.<appointmentId>`) 24 hours before an appointment; the message is a hint, the consumer reads the appointment.
 * - `pay.webhook`: what a payment provider calls back (the webhook of n1co). The public route only checks the signature and puts the delivery here, so the provider is
 *   answered at once and the work (ask the provider, tell schedule) is retried by the queue; it is a command to the service itself, not a fact to announce.
 *
 * The owner is the service that consumes the queue and creates it (its `serverless.yml`); everybody else sends through the
 * client of that service (`ScheduleQueueClient`), never by the name.
 */
export interface QueueSpec {
  /** Namespace of the service that owns (consumes) the queue */
  readonly owner: string;
  /** The only FIFO queue is the one that decides the agenda: group = the slot's agenda, dedup = the request id */
  readonly fifo?: true;
  /** SQS holds a message back up to 900 seconds: the longest `delaySeconds` it accepts */
  readonly maxDelaySeconds?: number;
}

export const QUEUES = {
  'sch.appointmentRequest': { owner: 'sch', fifo: true },
  'sch.reservationExpiry': { owner: 'sch', maxDelaySeconds: 900 },
  'sch.appointmentReminder': { owner: 'sch' },
  'pay.webhook': { owner: 'pay' },
} as const satisfies Record<string, QueueSpec>;

export type QueueRef = keyof typeof QUEUES;
