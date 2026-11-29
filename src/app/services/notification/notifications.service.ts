import { Injectable, NgZone } from '@angular/core';
import {
  LocalNotifications,
  LocalNotificationSchema,
  PendingLocalNotificationSchema,
  ActionPerformed,
  CancelOptions,
} from '@capacitor/local-notifications';
import {
  Capacitor,
  PluginListenerHandle,
} from '@capacitor/core';
import { Subject } from 'rxjs';
import { Router } from '@angular/router';

import { StorageService } from '../storage/storage.service';
import { StudyTasksService } from '../study-tasks/study-tasks.service';
import { EventTrackingService } from '../event-tracking/event-tracking.service';

import { Task } from 'src/app/interfaces/types';

type NotificationRefreshReason =
  | 'enrollment'
  | 'app_start'
  | 'app_resume'
  | 'home_enter'
  | 'module_submitted'
  | 'task_state_changed'
  | 'settings_changed'
  | 'manual_refresh'
  | 'unknown';

interface NotificationSnapshotEntry {
  notification_id: number;
  task_id: string | null;
  module_id: string | null;
  module_name: string | null;
  task_type: string | null;
  scheduled_at: string | null;
}

@Injectable({
  providedIn: 'root',
})
export class NotificationsService {
  private readonly CHANNEL_ID = 'default';

  /**
   * Keep a bounded rolling queue for cross-platform compatibility.
   * Additional future prompts are added whenever the app next reconciles.
   */
  private readonly MAX_SCHEDULE = 64;

  /**
   * Notification IDs are deterministic so the same task/reminder can
   * be recognized across app launches and queue reconciliation.
   */
  private readonly REMINDER_MULTIPLIER = 100;
  private readonly IMMEDIATE_OFFSET = 1000;

  private readonly deliveredSub =
    new Subject<void>();

  public readonly onDelivered$ =
    this.deliveredSub.asObservable();

  private receivedListener?:
    PluginListenerHandle;

  private actionListener?:
    PluginListenerHandle;

  /**
   * Serializes queue reconciliation so concurrent app lifecycle events
   * cannot modify the native notification queue at the same time.
   */
  private reconciliationChain:
    Promise<void> = Promise.resolve();

  constructor(
    private readonly storage:
      StorageService,
    private readonly studyTasks:
      StudyTasksService,
    private readonly eventTracking:
      EventTrackingService,
    private readonly router:
      Router,
    private readonly ngZone:
      NgZone,
  ) {}

  /**
   * Initializes notification permissions, the Android channel,
   * and native listeners.
   */
  public async initialize(): Promise<void> {
    console.log(
      '[Notif] initialize start',
      Capacitor.getPlatform(),
    );
  
    await this.requestPermissions();
  
    console.log(
      '[Notif] permission step complete',
    );
  
    if (
      Capacitor.getPlatform() ===
      'android'
    ) {
      await this.ensureExactAlarmPermission();
  
      console.log(
        '[Notif] exact alarm step complete',
      );
  
      await LocalNotifications.createChannel({
        id: this.CHANNEL_ID,
        name: 'Default Notifications',
        importance: 5,
        visibility: 1,
      });
  
      console.log(
        '[Notif] Android channel ready',
      );
    }
  
    console.log(
      '[Notif] registering received listener',
    );
  
    await this.registerReceivedListener();
  
    console.log(
      '[Notif] received listener registered',
    );
  
    console.log(
      '[Notif] registering action listener',
    );
  
    await this.registerActionListener();
  
    console.log(
      '[Notif] action listener registered',
    );
  
    console.log(
      '[Notif] initialize complete',
      Capacitor.getPlatform(),
    );
  }

  /**
   * Requests notification permission when required.
   */
  public async requestPermissions():
    Promise<void> {
    const permission =
      await LocalNotifications.checkPermissions();

    if (
      permission.display !==
      'granted'
    ) {
      await LocalNotifications
        .requestPermissions();
    }
  }

  /**
 * Checks whether Android allows this app to schedule exact alarms.
 * If not, opens the system "Alarms & reminders" settings screen.
 *
 * Android only. iOS behavior is unchanged.
 */
public async ensureExactAlarmPermission(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') {
    return;
  }

  try {
    const status =
      await LocalNotifications.checkExactNotificationSetting();

    console.log(
      '[Notif] Exact alarm permission:',
      status.exact_alarm,
    );

    if (status.exact_alarm !== 'granted') {
      console.log(
        '[Notif] Exact alarm permission not granted; opening settings',
      );

      await LocalNotifications.changeExactNotificationSetting();
    }
  } catch (error) {
    console.warn(
      '[Notif] Unable to check exact alarm permission',
      error,
    );
  }
}

  /**
   * Tracks notifications reported as delivered by the native plugin.
   *
   * Delivery tracking is diagnostic only; task availability is always
   * determined from persisted task state.
   */
  private async registerReceivedListener():
    Promise<void> {
    if (this.receivedListener) {
      return;
    }

    this.receivedListener =
      await LocalNotifications.addListener(
        'localNotificationReceived',
        async (notification) => {
          const extra =
            notification.extra as {
              task_id?: string;
              task_type?:
                | 'survey'
                | 'pvt';
            };

          const taskId =
            extra?.task_id != null
              ? String(
                  extra.task_id,
                )
              : undefined;

          let task:
            Task | null = null;

          if (taskId) {
            try {
              task =
                await this.storage
                  .getTaskByID(
                    taskId,
                  );
            } catch (error) {
              console.warn(
                '[Notif] Unable to resolve delivered notification task',
                taskId,
                error,
              );
            }
          }

          const deliveredAt =
            new Date().toISOString();

          console.log(
            '[Notif] delivered',
            {
              notificationId:
                notification.id,
              taskId:
                taskId ?? null,
              scheduledAt:
                task?.time ?? null,
              deliveredAt,
            },
          );

          void this.eventTracking.track(
            'notification_delivered',
            {
              task_id: taskId,
              module_id:
                task?.uuid,
              metadata: {
                module_name:
                  task?.name ?? null,

                platform:
                  Capacitor.getPlatform(),

                notification_id:
                  notification.id,

                task_type:
                  extra?.task_type ??
                  task?.type ??
                  null,

                scheduled_at:
                  task?.time ?? null,

                delivered_at:
                  deliveredAt,
              },
            },
          );

          this.ngZone.run(() => {
            this.deliveredSub.next();
          });
        },
      );
  }

  /**
 * Tracks notification taps and routes to the appropriate task occurrence.
 *
 * For non-sticky repeated EMA modules, a stale notification action may
 * occasionally refer to an earlier sampling occurrence. If that occurrence
 * is no longer available, route to the most recent currently available
 * occurrence of the same module instead.
 *
 * Sticky notifications always remain tied to their original task.
 */
private async registerActionListener():
Promise<void> {
if (this.actionListener) {
  return;
}

this.actionListener =
  await LocalNotifications.addListener(
    'localNotificationActionPerformed',
    async (
      action: ActionPerformed,
    ) => {
      /*
       * Android normally removes clicked notifications automatically
       * because buildNotification() uses autoCancel: true.
       *
       * Explicitly remove the matching delivered notification as a
       * safeguard. Capacitor requires the complete
       * DeliveredNotificationSchema here, so retrieve the delivered
       * notifications first instead of passing only an ID.
       */
      try {
        const delivered =
          await LocalNotifications
            .getDeliveredNotifications();

        const matchingNotifications =
          delivered.notifications.filter(
            (notification) =>
              notification.id ===
              action.notification.id,
          );

        if (
          matchingNotifications.length >
          0
        ) {
          await LocalNotifications
            .removeDeliveredNotifications({
              notifications:
                matchingNotifications,
            });
        }
      } catch (error) {
        console.warn(
          '[Notif] Failed to remove acted-on notification',
          action.notification.id,
          error,
        );
      }

      const extra =
        action.notification.extra as {
          task_id?: string;
          task_type?:
            | 'survey'
            | 'pvt';
        };

      const originalTaskId =
        extra?.task_id != null
          ? String(
              extra.task_id,
            )
          : undefined;

      if (!originalTaskId) {
        console.warn(
          '[Notif] Notification action did not contain a task ID',
          action.notification.id,
        );

        return;
      }

      let originalTask:
        Task | null = null;

      try {
        originalTask =
          await this.storage
            .getTaskByID(
              originalTaskId,
            );
      } catch (error) {
        console.warn(
          '[Notif] Unable to resolve task for notification action',
          originalTaskId,
          error,
        );
      }

      const tappedAt =
        new Date().toISOString();

      console.log(
        '[Notif] tapped notification details',
        {
          notificationId:
            action.notification.id,

          extraTaskId:
            originalTaskId,

          resolvedTaskId:
            originalTask?.task_id ??
            null,

          moduleId:
            originalTask?.uuid ??
            null,

          scheduledAt:
            originalTask?.time ??
            null,

          timeout:
            originalTask?.timeout ??
            null,

          timeoutAfter:
            originalTask?.timeout_after ??
            null,

          completed:
            originalTask?.completed ??
            null,

          tappedAt,
        },
      );

      /*
       * Track the notification that was actually tapped.
       *
       * Keep the ORIGINAL task here even if navigation is later
       * recovered to a newer occurrence of the same module.
       */
      void this.eventTracking.track(
        'notification_tapped',
        {
          task_id:
            originalTaskId,

          module_id:
            originalTask?.uuid,

          metadata: {
            module_name:
              originalTask?.name ??
              null,

            platform:
              Capacitor.getPlatform(),

            notification_id:
              action.notification.id,

            task_type:
              extra?.task_type ??
              originalTask?.type ??
              null,

            scheduled_at:
              originalTask?.time ??
              null,

            tapped_at:
              tappedAt,

            timeout:
              originalTask?.timeout ??
              null,

            timeout_after:
              originalTask
                ?.timeout_after ??
              null,

            completed:
              originalTask?.completed ??
              null,
          },
        },
      );

      if (!originalTask) {
        console.warn(
          '[Notif] Cannot route notification because original task could not be resolved',
          originalTaskId,
        );

        return;
      }

      const todos =
        await this.studyTasks
          .getToDos();

      /*
       * First preference:
       * open the exact task occurrence represented by the notification
       * if that occurrence is still currently available.
       */
      const exactTask =
        todos.find(
          (todo) =>
            todo.task_id != null &&
            String(
              todo.task_id,
            ) ===
              originalTaskId,
        );

      let navigationTask:
        Task | null =
          exactTask ?? null;

      /*
       * For NON-STICKY repeated EMA modules:
       *
       * If the exact occurrence has expired/disappeared, recover to
       * the most recent currently available occurrence of the same
       * module.
       *
       * Example:
       *
       * task 109 = Mood & Anxiety 08:24, expired
       * task 110 = Mood & Anxiety 10:28, currently available
       *
       * A stale action for 109 therefore opens 110.
       *
       * The missed occurrence remains missed. The participant's
       * response is recorded against the currently valid occurrence.
       *
       * Sticky tasks are excluded because their reminders belong to
       * their original canonical task occurrence.
       */
      if (
        !navigationTask &&
        !originalTask.sticky
      ) {
        const sameModuleCandidates =
          todos
            .filter(
              (todo) =>
                todo.task_id != null &&
                !todo.sticky &&
                todo.uuid ===
                  originalTask.uuid,
            )
            .sort(
              (a, b) =>
                new Date(
                  b.time,
                ).getTime() -
                new Date(
                  a.time,
                ).getTime(),
            );

        if (
          sameModuleCandidates.length >
          0
        ) {
          navigationTask =
            sameModuleCandidates[0];

          console.warn(
            '[Notif] Recovered stale non-sticky notification action',
            {
              notificationId:
                action.notification.id,

              originalTaskId,

              originalScheduledAt:
                originalTask.time,

              recoveredTaskId:
                navigationTask.task_id,

              recoveredScheduledAt:
                navigationTask.time,

              moduleId:
                originalTask.uuid,
            },
          );
        }
      }

      /*
       * Nothing corresponding to this notification is currently
       * actionable.
       *
       * The notification has already been removed from the system
       * notification shade above, so do not navigate to an expired
       * or completed occurrence.
       */
      if (!navigationTask) {
        console.warn(
          '[Notif] No currently available task found for notification action',
          {
            notificationId:
              action.notification.id,

            originalTaskId,

            moduleId:
              originalTask.uuid,

            sticky:
              originalTask.sticky,
          },
        );

        return;
      }

      const navigationTaskId =
        String(
          navigationTask.task_id,
        );

      const navigationTaskType =
        navigationTask.type;

      this.ngZone.run(() => {
        if (
          navigationTaskType ===
          'pvt'
        ) {
          void this.router
            .navigateByUrl(
              `/pvt/${navigationTaskId}`,
            );

          return;
        }

        void this.router
          .navigateByUrl(
            `/survey/${navigationTaskId}`,
          );
      });
    },
  );
}

  /**
   * Applies a stable pseudo-random offset within ±minutes.
   * The same reminder receives the same jitter across reconciliations.
   */
  private jitter(
    date: Date,
    minutes: number,
    seed: string,
  ): Date {
    const jitteredDate =
      new Date(date);

    if (
      !Number.isFinite(minutes) ||
      minutes <= 0
    ) {
      return jitteredDate;
    }

    const wholeMinutes =
      Math.floor(minutes);

    if (
      wholeMinutes <= 0
    ) {
      return jitteredDate;
    }

    let hash = 0;

    for (
      let index = 0;
      index < seed.length;
      index++
    ) {
      hash =
        Math.imul(
          31,
          hash,
        ) +
        seed.charCodeAt(
          index,
        );

      hash |= 0;
    }

    const range =
      wholeMinutes * 2 + 1;

    const delta =
      (hash >>> 0) %
        range -
      wholeMinutes;

    jitteredDate.setMinutes(
      jitteredDate.getMinutes() +
        delta,
    );

    return jitteredDate;
  }

  /**
   * Returns the base native notification ID for a task.
   */
  private getBaseNotificationId(
    task: Task,
  ): number | null {
    const id =
      Number(task.task_id);

    return Number.isInteger(id)
      ? id
      : null;
  }

  /**
   * Returns the native notification ID for a sticky reminder.
   */
  private getReminderNotificationId(
    task: Task,
    index: number,
  ): number | null {
    const baseId =
      this.getBaseNotificationId(
        task,
      );

    if (baseId === null) {
      return null;
    }

    return (
      baseId *
        this.REMINDER_MULTIPLIER +
      index +
      1
    );
  }

  /**
   * Returns the native notification ID for an immediate recovery prompt.
   */
  private getImmediateNotificationId(
    task: Task,
  ): number | null {
    const baseId =
      this.getBaseNotificationId(
        task,
      );

    if (baseId === null) {
      return null;
    }

    return (
      baseId *
        this.IMMEDIATE_OFFSET +
      1
    );
  }

  /**
   * Builds a standard task notification.
   */
  private buildNotification(
    task: Task,
    notificationId: number,
    scheduledAt: Date,
    kind:
      | 'base'
      | 'reminder'
      | 'catchup',
  ): LocalNotificationSchema {
    return {
      id:
        notificationId,

      title:
        task.alert_title,

      body:
        task.alert_message,

      smallIcon:
        'res://notification_icon',

      largeIcon:
        'res://notification_icon',

      extra: {
        task_id:
          task.task_id,

        task_type:
          task.type,

        notification_kind:
          kind,
      },

      ongoing:
        false,

      autoCancel:
        true,

      channelId:
        this.CHANNEL_ID,

      schedule: {
        at:
          scheduledAt,

        allowWhileIdle:
          true,
      },
    };
  }

  /**
   * Schedules one notification and returns whether native scheduling
   * completed successfully.
   */
  private async scheduleOne(
    notification:
      LocalNotificationSchema,
  ): Promise<boolean> {
    try {
      await LocalNotifications.schedule({
        notifications: [
          notification,
        ],
      });

      return true;
    } catch (error) {
      console.error(
        '[Notif] Failed to schedule notification',
        notification.id,
        error,
      );

      return false;
    }
  }

  /**
   * Persists notification history after native scheduling succeeds.
   */
  private async markScheduled(
    notificationId: number,
    history: Set<number>,
  ): Promise<void> {
    if (
      history.has(
        notificationId,
      )
    ) {
      return;
    }

    history.add(
      notificationId,
    );

    await this.storage
      .markNotificationScheduled(
        notificationId,
      );
  }

  /**
   * Cancels pending notifications associated with a single generated task.
   */
  public async cancelPendingForBaseTask(
    taskId: string,
  ): Promise<number> {
    try {
      const { notifications } =
        await LocalNotifications
          .getPending();

      const toCancel =
        notifications
          .filter(
            (
              notification,
            ) =>
              String(
                notification
                  .extra
                  ?.task_id,
              ) ===
              String(taskId),
          )
          .map(
            (
              notification,
            ) => ({
              id:
                notification.id,
            }),
          );

      if (
        !toCancel.length
      ) {
        return 0;
      }

      await LocalNotifications.cancel({
        notifications:
          toCancel,
      } as CancelOptions);

      return toCancel.length;
    } catch (error) {
      console.error(
        '[Notif] cancelPendingForBaseTask failed',
        taskId,
        error,
      );

      return 0;
    }
  }

  /**
   * Cancels all currently pending local notifications.
   *
   * Used for explicit notification disablement and study withdrawal,
   * not routine queue refreshes.
   */
  public async cancelAll():
    Promise<void> {
    const pending =
      await this.getPending();

    if (
      !pending.length
    ) {
      return;
    }

    await LocalNotifications.cancel({
      notifications:
        pending.map(
          (
            notification,
          ) => ({
            id:
              notification.id,
          }),
        ),
    } as CancelOptions);
  }

  /**
   * Returns notifications currently pending with the native OS.
   */
  public async getPending():
    Promise<
      LocalNotificationSchema[]
    > {
    const { notifications } =
      await LocalNotifications
        .getPending();

    return notifications.map(
      (
        notification:
          PendingLocalNotificationSchema,
      ) => ({
        id:
          notification.id,

        title:
          notification.title,

        body:
          notification.body,

        schedule:
          notification.schedule,

        extra:
          notification.extra,
      }),
    );
  }

  /**
   * Serializes notification queue reconciliation.
   */
  public async setNext30Notifications(
    fireOverdueNow = false,
    reason:
      NotificationRefreshReason =
      'unknown',
    overdueTaskIds?: string[],
  ): Promise<void> {
    const reconcile =
      async (): Promise<void> => {
        await this.reconcileNotifications(
          fireOverdueNow,
          reason,
          overdueTaskIds,
        );
      };

    const run =
      this.reconciliationChain.then(
        reconcile,
        reconcile,
      );

    this.reconciliationChain =
      run.catch((error) => {
        console.error(
          '[Notif] Queue reconciliation failed',
          error,
        );
      });

    await run;
  }

  /**
 * Reconciles persisted task state with the native notification queue.
 *
 * Existing valid notifications are preserved. Invalid notifications are
 * removed, currently valid overdue tasks are recovered first, and remaining
 * queue capacity is filled with future notifications.
 */
private async reconcileNotifications(
  fireOverdueNow: boolean,
  reason: NotificationRefreshReason,
  overdueTaskIds?: string[],
): Promise<void> {
  console.log(
    '[Notif] reconcileNotifications',
    {
      fireOverdueNow,
      reason,
      overdueTaskIds:
        overdueTaskIds ?? null,
    },
  );

  const tasks =
    (await this.storage.getTasks()) ?? [];

  const now =
    Date.now();

  let pendingBefore =
    await this.getPending();

  /**
   * Enrollment starts a new notification namespace.
   * Pending notifications from a previous study must not survive.
   */
  if (
    reason === 'enrollment'
  ) {
    if (
      pendingBefore.length
    ) {
      await LocalNotifications.cancel({
        notifications:
          pendingBefore.map(
            (notification) => ({
              id: notification.id,
            }),
          ),
      } as CancelOptions);
    }

    pendingBefore = [];
  }

  const notificationsEnabled =
    await this.storage.notificationsEnabled();

  if (
    !notificationsEnabled
  ) {
    const before =
      pendingBefore;

    if (
      before.length
    ) {
      await LocalNotifications.cancel({
        notifications:
          before.map(
            (notification) => ({
              id: notification.id,
            }),
          ),
      } as CancelOptions);
    }

    this.trackNotificationQueueChange(
      before,
      [],
      tasks,
      reason,
      fireOverdueNow,
      overdueTaskIds,
      'disabled',
    );

    return;
  }

  const permission =
    await LocalNotifications
      .checkPermissions();

  if (
    permission.display !==
    'granted'
  ) {
    const before =
      pendingBefore;

    if (
      before.length
    ) {
      await LocalNotifications.cancel({
        notifications:
          before.map(
            (notification) => ({
              id: notification.id,
            }),
          ),
      } as CancelOptions);
    }

    this.trackNotificationQueueChange(
      before,
      [],
      tasks,
      reason,
      fireOverdueNow,
      overdueTaskIds,
      'permission_denied',
    );

    return;
  }

  const tasksById =
    new Map<string, Task>(
      tasks.map(
        (task) => [
          String(task.task_id),
          task,
        ],
      ),
    );

  const history =
    new Set(
      await this.storage
        .getScheduledNotificationIds(),
    );

  const stateInitialized =
    await this.storage
      .isNotificationStateInitialized();

  /**
   * Migrates participants updating from a version without persistent
   * scheduling history.
   *
   * Existing pending notifications and past unlocked tasks are treated
   * as already handled to avoid duplicate catch-up notifications.
   */
  if (
    !stateInitialized
  ) {
    for (
      const notification of
      pendingBefore
    ) {
      await this.markScheduled(
        notification.id,
        history,
      );

      const taskId =
        notification.extra
          ?.task_id != null
          ? String(
              notification
                .extra
                .task_id,
            )
          : null;

      if (taskId) {
        const task =
          tasksById.get(
            taskId,
          );

        const baseId =
          task
            ? this.getBaseNotificationId(
                task,
              )
            : null;

        if (
          baseId !== null
        ) {
          await this.markScheduled(
            baseId,
            history,
          );
        }
      }
    }

    if (
      reason !== 'enrollment'
    ) {
      for (
        const task of tasks
      ) {
        const taskTime =
          new Date(
            task.time,
          ).getTime();

        if (
          Number.isNaN(
            taskTime,
          ) ||
          taskTime > now
        ) {
          continue;
        }

        if (
          task.completed ||
          task.hidden
        ) {
          continue;
        }

        if (
          !this.studyTasks
            .checkTaskIsUnlocked(
              task,
              tasks,
            )
        ) {
          continue;
        }

        const baseId =
          this.getBaseNotificationId(
            task,
          );

        if (
          baseId !== null
        ) {
          await this.markScheduled(
            baseId,
            history,
          );
        }
      }
    }

    await this.storage
      .markNotificationStateInitialized();
  }

  /**
   * Remove only notifications whose task is no longer eligible.
   * Valid native alarms are kept untouched.
   */
  const stalePending =
    pendingBefore.filter(
      (notification) => {
        const taskId =
          notification.extra
            ?.task_id != null
            ? String(
                notification
                  .extra
                  .task_id,
              )
            : null;

        if (!taskId) {
          return true;
        }

        const task =
          tasksById.get(
            taskId,
          );

        if (!task) {
          return true;
        }

        if (
          task.completed ||
          task.hidden
        ) {
          return true;
        }

        if (
          !this.studyTasks
            .checkTaskIsUnlocked(
              task,
              tasks,
            )
        ) {
          return true;
        }

        if (
          this.studyTasks
            .isTaskExpired(
              task,
              now,
            )
        ) {
          return true;
        }

        return false;
      },
    );

  if (
    stalePending.length
  ) {
    await LocalNotifications.cancel({
      notifications:
        stalePending.map(
          (notification) => ({
            id: notification.id,
          }),
        ),
    } as CancelOptions);
  }

  let pending =
    await this.getPending();

  /**
   * Synchronize persistent history with alarms already registered
   * with the operating system.
   */
  for (
    const notification of
    pending
  ) {
    await this.markScheduled(
      notification.id,
      history,
    );

    const taskId =
      notification.extra
        ?.task_id != null
        ? String(
            notification
              .extra
              .task_id,
          )
        : null;

    const task =
      taskId
        ? tasksById.get(
            taskId,
          )
        : undefined;

    const baseId =
      task
        ? this.getBaseNotificationId(
            task,
          )
        : null;

    if (
      baseId !== null
    ) {
      await this.markScheduled(
        baseId,
        history,
      );
    }
  }

  const pendingById =
    new Map<
      number,
      LocalNotificationSchema
    >(
      pending.map(
        (notification) => [
          notification.id,
          notification,
        ],
      ),
    );

  const sortedTasks =
    [...tasks].sort(
      (a, b) =>
        new Date(
          a.time,
        ).getTime() -
        new Date(
          b.time,
        ).getTime(),
    );

  /**
   * Recover valid overdue tasks before filling the queue with future
   * notifications.
   *
   * Only one overdue occurrence per module is recovered, preventing
   * multiple stale prompts from the same repeated EMA module.
   */
  if (
    pending.length <
    this.MAX_SCHEDULE
  ) {
    const explicitlyAllowed =
      overdueTaskIds !== undefined
        ? new Set(
            overdueTaskIds.map(
              String,
            ),
          )
        : null;

    const latestRecoverableByModule =
      new Map<string, Task>();

    for (
      const task of
      sortedTasks
    ) {
      if (
        task.completed ||
        task.hidden
      ) {
        continue;
      }

      if (
        !this.studyTasks
          .checkTaskIsUnlocked(
            task,
            tasks,
          )
      ) {
        continue;
      }

      if (
        this.studyTasks
          .isTaskExpired(
            task,
            now,
          )
      ) {
        continue;
      }

      const taskTime =
        new Date(
          task.time,
        ).getTime();

      if (
        Number.isNaN(
          taskTime,
        ) ||
        taskTime > now
      ) {
        continue;
      }

      const baseId =
        this.getBaseNotificationId(
          task,
        );

      if (
        baseId === null
      ) {
        continue;
      }

      /**
       * If this occurrence has already been scheduled previously,
       * its absence from the pending queue is treated as delivery or
       * consumption rather than a reason to notify again.
       */
      if (
        history.has(
          baseId,
        )
      ) {
        continue;
      }

      /**
       * Submission-triggered recovery is restricted to tasks that became
       * newly unlocked because of that submission.
       */
      if (
        reason ===
          'module_submitted' &&
        explicitlyAllowed &&
        !explicitlyAllowed.has(
          String(
            task.task_id,
          ),
        )
      ) {
        continue;
      }

      const existing =
        latestRecoverableByModule.get(
          task.uuid,
        );

      if (!existing) {
        latestRecoverableByModule.set(
          task.uuid,
          task,
        );

        continue;
      }

      const existingTime =
        new Date(
          existing.time,
        ).getTime();

      if (
        taskTime >
        existingTime
      ) {
        latestRecoverableByModule.set(
          task.uuid,
          task,
        );
      }
    }

    const recoverableTasks =
      Array.from(
        latestRecoverableByModule
          .values(),
      ).sort(
        (a, b) =>
          new Date(
            a.time,
          ).getTime() -
          new Date(
            b.time,
          ).getTime(),
      );

    for (
      const task of
      recoverableTasks
    ) {
      if (
        pending.length >=
        this.MAX_SCHEDULE
      ) {
        break;
      }

      const baseId =
        this.getBaseNotificationId(
          task,
        );

      const immediateId =
        this.getImmediateNotificationId(
          task,
        );

      if (
        baseId === null ||
        immediateId === null
      ) {
        continue;
      }

      if (
        pendingById.has(
          immediateId,
        )
      ) {
        await this.markScheduled(
          baseId,
          history,
        );

        continue;
      }

      const scheduledAt =
        new Date(
          Date.now() + 1000,
        );

      const notification =
        this.buildNotification(
          task,
          immediateId,
          scheduledAt,
          'catchup',
        );

      console.log(
        '[Notif] recovering valid overdue task',
        {
          taskId:
            task.task_id,

          moduleId:
            task.uuid,

          originallyScheduledAt:
            task.time,

          catchupAt:
            scheduledAt
              .toISOString(),
        },
      );

      const success =
        await this.scheduleOne(
          notification,
        );

      if (!success) {
        continue;
      }

      /**
       * The base occurrence is now handled. This prevents another
       * catch-up from being generated on the next app lifecycle event.
       */
      await this.markScheduled(
        baseId,
        history,
      );

      await this.markScheduled(
        immediateId,
        history,
      );

      pending.push(
        notification,
      );

      pendingById.set(
        immediateId,
        notification,
      );
    }
  }

  /**
   * Build future notification candidates after currently actionable
   * overdue tasks have received priority.
   */
  const futureCandidates:
    Array<{
      notification:
        LocalNotificationSchema;
      task:
        Task;
    }> = [];

  for (
    const task of
    sortedTasks
  ) {
    if (
      task.completed ||
      task.hidden
    ) {
      continue;
    }

    if (
      !this.studyTasks
        .checkTaskIsUnlocked(
          task,
          tasks,
        )
    ) {
      continue;
    }

    if (
      this.studyTasks
        .isTaskExpired(
          task,
          now,
        )
    ) {
      continue;
    }

    const baseTime =
      new Date(
        task.time,
      );

    if (
      Number.isNaN(
        baseTime.getTime(),
      )
    ) {
      console.warn(
        '[Notif] Invalid task time',
        task.task_id,
        task.time,
      );

      continue;
    }

    const baseId =
      this.getBaseNotificationId(
        task,
      );

    if (
      baseId === null
    ) {
      console.warn(
        '[Notif] Invalid task ID',
        task.task_id,
      );

      continue;
    }

    if (
      baseTime.getTime() >
      now
    ) {
      futureCandidates.push({
        task,

        notification:
          this.buildNotification(
            task,
            baseId,
            baseTime,
            'base',
          ),
      });
    }

    if (
      !task.sticky ||
      !task.reminder_times
        ?.length
    ) {
      continue;
    }

    const jitterMinutes =
      task.random
        ? task.random_interval ??
          0
        : 0;

    for (
      let index = 0;
      index <
      task.reminder_times.length;
      index++
    ) {
      const reminderId =
        this.getReminderNotificationId(
          task,
          index,
        );

      if (
        reminderId === null
      ) {
        continue;
      }

      let reminderAt =
        this.combineDateWithHM(
          baseTime,
          task.reminder_times[
            index
          ],
        );

      if (
        jitterMinutes > 0
      ) {
        reminderAt =
          this.jitter(
            reminderAt,
            jitterMinutes,
            `${task.task_id}:${index}`,
          );
      }

      if (
        reminderAt.getTime() <=
        now
      ) {
        continue;
      }

      futureCandidates.push({
        task,

        notification:
          this.buildNotification(
            task,
            reminderId,
            reminderAt,
            'reminder',
          ),
      });
    }
  }

  futureCandidates.sort(
    (a, b) => {
      const aTime =
        a.notification
          .schedule?.at
          ? new Date(
              a.notification
                .schedule.at,
            ).getTime()
          : Number.MAX_SAFE_INTEGER;

      const bTime =
        b.notification
          .schedule?.at
          ? new Date(
              b.notification
                .schedule.at,
            ).getTime()
          : Number.MAX_SAFE_INTEGER;

      return (
        aTime -
        bTime
      );
    },
  );

  /**
   * Fill remaining queue capacity with future notifications.
   * Existing native alarms are not cancelled or recreated.
   */
  for (
    const candidate of
    futureCandidates
  ) {
    if (
      pending.length >=
      this.MAX_SCHEDULE
    ) {
      break;
    }

    const notification =
      candidate.notification;

    if (
      pendingById.has(
        notification.id,
      )
    ) {
      continue;
    }

    const success =
      await this.scheduleOne(
        notification,
      );

    if (!success) {
      continue;
    }

    await this.markScheduled(
      notification.id,
      history,
    );

    pending.push(
      notification,
    );

    pendingById.set(
      notification.id,
      notification,
    );
  }

  const pendingAfter =
    await this.getPending();

  console.log(
    '[Notif] reconciliation complete',
    {
      previousPending:
        pendingBefore.length,

      pending:
        pendingAfter.length,

      capacity:
        this.MAX_SCHEDULE,
    },
  );

  this.trackNotificationQueueChange(
    pendingBefore,
    pendingAfter,
    tasks,
    reason,
    fireOverdueNow,
    overdueTaskIds,
  );
}

  /**
   * Combines a task date with an HH:mm reminder time.
   */
  private combineDateWithHM(
    base: Date,
    hm: string,
  ): Date {
    const [
      hours,
      minutes,
    ] =
      (hm || '')
        .split(':')
        .map(Number);

    if (
      !Number.isInteger(
        hours,
      ) ||
      !Number.isInteger(
        minutes,
      ) ||
      hours < 0 ||
      hours > 23 ||
      minutes < 0 ||
      minutes > 59
    ) {
      console.warn(
        '[Notif] Invalid reminder time',
        hm,
      );

      return new Date(
        base,
      );
    }

    const date =
      new Date(base);

    date.setHours(
      hours,
      minutes,
      0,
      0,
    );

    return date;
  }

  /**
   * Converts pending notifications into dashboard-friendly metadata.
   */
  private buildNotificationSnapshot(
    notifications:
      LocalNotificationSchema[],
    tasks: Task[],
  ): NotificationSnapshotEntry[] {
    const tasksById =
      new Map(
        tasks.map(
          (task) => [
            String(
              task.task_id,
            ),
            task,
          ],
        ),
      );

    return notifications
      .map(
        (
          notification,
        ) => {
          const taskId =
            notification.extra
              ?.task_id != null
              ? String(
                  notification
                    .extra
                    .task_id,
                )
              : null;

          const task =
            taskId
              ? tasksById.get(
                  taskId,
                )
              : undefined;

          const scheduledAt =
            notification
              .schedule?.at;

          const scheduledDate =
            scheduledAt
              ? new Date(
                  scheduledAt,
                )
              : null;

          return {
            notification_id:
              notification.id,

            task_id:
              taskId,

            module_id:
              task?.uuid ??
              null,

            module_name:
              task?.name ??
              null,

            task_type:
              notification
                .extra
                ?.task_type ??
              task?.type ??
              null,

            scheduled_at:
              scheduledDate &&
              !Number.isNaN(
                scheduledDate
                  .getTime(),
              )
                ? scheduledDate
                    .toISOString()
                : null,
          };
        },
      )
      .sort(
        (
          a,
          b,
        ) =>
          a.notification_id -
          b.notification_id,
      );
  }

  /**
   * Returns whether a pending notification changed meaningfully.
   */
  private notificationEntryChanged(
    before:
      NotificationSnapshotEntry,
    after:
      NotificationSnapshotEntry,
  ): boolean {
    return (
      before.task_id !==
        after.task_id ||
      before.module_id !==
        after.module_id ||
      before.scheduled_at !==
        after.scheduled_at ||
      before.task_type !==
        after.task_type
    );
  }

  /**
   * Tracks meaningful changes to the native notification queue.
   */
  private trackNotificationQueueChange(
    before:
      LocalNotificationSchema[],
    after:
      LocalNotificationSchema[],
    tasks:
      Task[],
    reason:
      NotificationRefreshReason,
    fireOverdueNow:
      boolean,
    overdueTaskIds?:
      string[],
    status:
      | 'scheduled'
      | 'disabled'
      | 'permission_denied' =
      'scheduled',
  ): void {
    const beforeSnapshot =
      this.buildNotificationSnapshot(
        before,
        tasks,
      );

    const afterSnapshot =
      this.buildNotificationSnapshot(
        after,
        tasks,
      );

    const beforeById =
      new Map(
        beforeSnapshot.map(
          (
            notification,
          ) => [
            notification
              .notification_id,
            notification,
          ],
        ),
      );

    const afterById =
      new Map(
        afterSnapshot.map(
          (
            notification,
          ) => [
            notification
              .notification_id,
            notification,
          ],
        ),
      );

    const added =
      afterSnapshot.filter(
        (
          notification,
        ) =>
          !beforeById.has(
            notification
              .notification_id,
          ),
      );

    const removed =
      beforeSnapshot.filter(
        (
          notification,
        ) =>
          !afterById.has(
            notification
              .notification_id,
          ),
      );

    const changed =
      afterSnapshot.filter(
        (
          notification,
        ) => {
          const previous =
            beforeById.get(
              notification
                .notification_id,
            );

          return (
            previous !==
              undefined &&
            this.notificationEntryChanged(
              previous,
              notification,
            )
          );
        },
      );

    if (
      added.length === 0 &&
      removed.length === 0 &&
      changed.length === 0
    ) {
      console.log(
        '[Notif] Queue unchanged; tracking event skipped',
      );

      return;
    }

    void this.eventTracking.track(
      'notification_scheduled',
      {
        metadata: {
          platform:
            Capacitor.getPlatform(),

          reason,

          status,

          fire_overdue_now:
            fireOverdueNow,

          catchup_task_ids:
            overdueTaskIds ??
            null,

          previous_pending_count:
            beforeSnapshot.length,

          pending_count:
            afterSnapshot.length,

          added_notifications:
            added,

          removed_notifications:
            removed,

          rescheduled_notifications:
            changed,

          notifications:
            afterSnapshot,
        },
      },
    );
  }
}