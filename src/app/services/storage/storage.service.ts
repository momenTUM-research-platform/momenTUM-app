import { Injectable } from '@angular/core';
import { Storage } from '@ionic/storage-angular';

import { Module, Study } from 'src/app/interfaces/study';
import {
  Log,
  Response,
  Task,
} from 'src/app/interfaces/types';
import { TrackingEvent } from 'src/app/interfaces/tracking-event';

import { UuidService } from '../uuid/uuid.service';

@Injectable({
  providedIn: 'root',
})
export class StorageService {
  private nStorage: Storage;

  readonly keys = {
    study: 'current-study',
    tasks: 'study-tasks',
    responses: 'responses',
    logs: 'logs',
    enrolment_date: 'enrolment-date',
    uuid: 'uuid',
    uuid_set: 'uuid-set',
    condition: 'condition',
    notifications_enabled: 'notifications_enabled',
    tracking_events: 'tracking-events',
    visible_tasks: 'visible-tasks',
    module_opened_at: 'module-opened-at',
    notification_state: 'notification-state',
    notification_state_initialized:
      'notification-state-initialized',
  };

  constructor(
    private storage: Storage,
    private uuidService: UuidService,
  ) {
    this.init();
  }

  /**
   * Initializes Ionic storage.
   */
  async init(): Promise<void> {
    this.nStorage =
      await this.storage.create();
  }

  /**
   * Removes all locally persisted application state.
   */
  async clear(): Promise<void> {
    await this.nStorage.clear();
  }

  /**
   * Returns all currently persisted storage keys.
   */
  async getKeys(): Promise<string[]> {
    return await this.nStorage.keys();
  }

  /**
   * Saves the complete generated task list.
   */
  async saveTasks(
    tasks: Task[],
  ): Promise<void> {
    const value =
      JSON.stringify(tasks);

    await this.nStorage.set(
      this.keys.tasks,
      value,
    );
  }

  /**
   * Saves or updates a single generated task.
   */
  async saveTask(
    task: Task,
  ): Promise<void> {
    const tasks =
      (await this.getTasks()) ?? [];

    const index =
      tasks.findIndex(
        (existingTask) =>
          existingTask.task_id ===
          task.task_id,
      );

    if (index >= 0) {
      tasks[index] = task;
    } else {
      tasks.push(task);
    }

    await this.saveTasks(tasks);
  }

  /**
   * Saves a response locally for later upload.
   */
  async saveResponse(
    response: Response,
  ): Promise<void> {
    const storedResponses =
      await this.nStorage.get(
        this.keys.responses,
      );

    const responses: Response[] =
      Array.isArray(storedResponses)
        ? storedResponses
        : [];

    responses.push(response);

    await this.nStorage.set(
      this.keys.responses,
      responses,
    );
  }

  /**
   * Saves the active study and creates a new local participant UUID.
   *
   * This is used for normal enrollment.
   */
  async saveStudy(
    study: Study,
  ): Promise<void> {
    await this.nStorage.set(
      this.keys.study,
      JSON.stringify(study),
    );

    const uuid =
      this.uuidService.generateUUID('');

    await this.nStorage.set(
      this.keys.uuid,
      uuid,
    );

    await this.nStorage.set(
      this.keys.uuid_set,
      true,
    );
  }

  /**
   * Saves a log entry locally.
   */
  async saveLog(
    log: Log,
  ): Promise<void> {
    const storedLogs =
      await this.nStorage.get(
        this.keys.logs,
      );

    const logs: Log[] =
      Array.isArray(storedLogs)
        ? storedLogs
        : [];

    logs.push(log);

    await this.nStorage.set(
      this.keys.logs,
      logs,
    );
  }

  /**
   * Persists the participant's randomized study condition.
   */
  async saveCondition(
    condition: string,
  ): Promise<void> {
    await this.nStorage.set(
      this.keys.condition,
      condition,
    );
  }

  /**
   * Stores the enrollment anchor used for relative schedules.
   *
   * Normal enrollment passes `new Date()`.
   * Recovery can pass the historical study start date.
   */
  async setEnrolmentDate(
    date: Date,
  ): Promise<void> {
    await this.nStorage.set(
      this.keys.enrolment_date,
      date,
    );
  }

  /**
   * Replaces the locally stored participant UUID.
   *
   * Used during study recovery to restore the original server-side identity.
   */
  async setUuid(
    uuid: string,
  ): Promise<void> {
    await this.nStorage.set(
      this.keys.uuid,
      uuid,
    );

    await this.nStorage.set(
      this.keys.uuid_set,
      true,
    );
  }

  /**
   * Enables or disables notifications.
   */
  async setNotificationsEnabled(
    value: boolean,
  ): Promise<void> {
    await this.nStorage.set(
      this.keys.notifications_enabled,
      value,
    );
  }

  /**
   * Returns the currently enrolled study.
   */
  async getStudy():
    Promise<Study | null> {
    const stored =
      await this.nStorage.get(
        this.keys.study,
      );

    if (stored === null) {
      return null;
    }

    return JSON.parse(
      stored,
    ) as Study;
  }

  /**
   * Returns the stored enrollment date.
   */
  async getEnrolmentDate():
    Promise<Date | null> {
    const value =
      await this.nStorage.get(
        this.keys.enrolment_date,
      );

    return value ?? null;
  }

  /**
   * Returns all generated tasks.
   */
  async getTasks():
    Promise<Task[] | null> {
    const stored =
      await this.nStorage.get(
        this.keys.tasks,
      );

    if (stored === null) {
      return null;
    }

    return JSON.parse(
      stored,
    ) as Task[];
  }

  /**
   * Returns the current participant UUID.
   */
  async getUuid():
    Promise<string | null> {
    return await this.nStorage.get(
      this.keys.uuid,
    );
  }

  /**
   * Returns one generated task by task ID.
   */
  async getTaskByID(
    taskId: string,
  ): Promise<Task | null> {
    const tasks =
      await this.getTasks();

    if (!tasks) {
      return null;
    }

    const task =
      tasks.find(
        (item) =>
          item.task_id === taskId,
      );

    if (!task) {
      throw new Error(
        'TaskNotFoundError',
      );
    }

    return task;
  }

  /**
   * Returns a module definition by module ID.
   */
  async getModuleByID(
    id: string,
  ): Promise<Module | null> {
    const study =
      await this.getStudy();

    if (!study) {
      return null;
    }

    const module =
      study.modules.find(
        (item) =>
          item.id === id,
      );

    if (!module) {
      throw new Error(
        'ModuleNotFoundError',
      );
    }

    return module;
  }

  /**
   * Returns whether notifications are enabled.
   *
   * Defaults to true when no value has been persisted yet.
   */
  async notificationsEnabled():
    Promise<boolean> {
    const stored =
      await this.nStorage.get(
        this.keys.notifications_enabled,
      );

    return stored == null
      ? true
      : stored;
  }

  /**
   * Returns responses waiting for upload.
   */
  async getPendingResponses():
    Promise<Response[]> {
    const responses =
      await this.nStorage.get(
        this.keys.responses,
      );

    return Array.isArray(responses)
      ? responses
      : [];
  }

  /**
   * Replaces the locally queued pending responses.
   */
  async setPendingResponses(
    responses: Response[],
  ): Promise<void> {
    await this.nStorage.set(
      this.keys.responses,
      responses,
    );
  }

  /**
   * Returns locally queued pending logs.
   */
  async getPendingLogs():
    Promise<Log[]> {
    const logs =
      await this.nStorage.get(
        this.keys.logs,
      );

    return Array.isArray(logs)
      ? logs
      : [];
  }

  /**
   * Saves an event-tracking record locally.
   */
  async saveTrackingEvent(
    event: TrackingEvent,
  ): Promise<void> {
    const storedEvents =
      await this.nStorage.get(
        this.keys.tracking_events,
      );

    const events: TrackingEvent[] =
      Array.isArray(storedEvents)
        ? storedEvents
        : [];

    events.push(event);

    await this.nStorage.set(
      this.keys.tracking_events,
      events,
    );
  }

  /**
   * Returns tracking events waiting for upload.
   */
  async getPendingTrackingEvents():
    Promise<TrackingEvent[]> {
    const events =
      await this.nStorage.get(
        this.keys.tracking_events,
      );

    return Array.isArray(events)
      ? events
      : [];
  }

  /**
   * Replaces locally queued tracking events.
   */
  async setPendingTrackingEvents(
    events: TrackingEvent[],
  ): Promise<void> {
    await this.nStorage.set(
      this.keys.tracking_events,
      events,
    );
  }

  /**
   * Returns module parameters for a generated task.
   */
  async getModuleParamsByTaskId(
    taskId: string,
  ) {
    const task =
      await this.getTaskByID(
        taskId,
      );

    if (!task) {
      throw new Error(
        'TaskNotFoundError',
      );
    }

    const module =
      await this.getModuleByID(
        task.uuid,
      );

    if (!module) {
      throw new Error(
        'ModuleNotFoundError',
      );
    }

    return module.params;
  }

  /**
   * Marks a task as having become visible.
   *
   * Returns true only the first time that task is marked visible.
   */
  async markTaskVisible(
    taskId: string,
  ): Promise<boolean> {
    const study =
      await this.getStudy();

    if (!study) {
      return false;
    }

    const stored =
      await this.nStorage.get(
        this.keys.visible_tasks,
      );

    const visibleTasks: string[] =
      Array.isArray(stored)
        ? stored
        : [];

    const marker =
      `${study.properties.study_id}:${taskId}`;

    if (
      visibleTasks.includes(
        marker,
      )
    ) {
      return false;
    }

    visibleTasks.push(marker);

    await this.nStorage.set(
      this.keys.visible_tasks,
      visibleTasks,
    );

    return true;
  }

  /**
   * Stores the time at which a generated task was opened.
   */
  async setModuleOpenedAt(
    taskId: string,
    timestampMs: number =
      Date.now(),
  ): Promise<void> {
    const study =
      await this.getStudy();

    if (!study) {
      return;
    }

    const stored =
      await this.nStorage.get(
        this.keys.module_opened_at,
      );

    const openedAt:
      Record<string, number> =
      stored &&
      typeof stored === 'object'
        ? stored
        : {};

    const marker =
      `${study.properties.study_id}:${taskId}`;

    openedAt[marker] =
      timestampMs;

    await this.nStorage.set(
      this.keys.module_opened_at,
      openedAt,
    );
  }

  /**
   * Returns the stored opening time for a generated task.
   */
  async getModuleOpenedAt(
    taskId: string,
  ): Promise<number | null> {
    const study =
      await this.getStudy();

    if (!study) {
      return null;
    }

    const stored =
      await this.nStorage.get(
        this.keys.module_opened_at,
      );

    if (
      !stored ||
      typeof stored !== 'object'
    ) {
      return null;
    }

    const marker =
      `${study.properties.study_id}:${taskId}`;

    const timestamp =
      stored[marker];

    return typeof timestamp ===
      'number'
      ? timestamp
      : null;
  }

  /**
   * Removes the stored task-opening timestamp after completion.
   */
  async clearModuleOpenedAt(
    taskId: string,
  ): Promise<void> {
    const study =
      await this.getStudy();

    if (!study) {
      return;
    }

    const stored =
      await this.nStorage.get(
        this.keys.module_opened_at,
      );

    if (
      !stored ||
      typeof stored !== 'object'
    ) {
      return;
    }

    const marker =
      `${study.properties.study_id}:${taskId}`;

    delete stored[marker];

    await this.nStorage.set(
      this.keys.module_opened_at,
      stored,
    );
  }

  /**
   * Returns native notification IDs already registered for this study.
   */
  async getScheduledNotificationIds():
    Promise<number[]> {
    const stored =
      await this.nStorage.get(
        this.keys.notification_state,
      );

    return Array.isArray(stored)
      ? stored.filter(
          (value) =>
            typeof value ===
              'number' &&
            Number.isInteger(
              value,
            ),
        )
      : [];
  }

  /**
   * Records a native notification ID after successful scheduling.
   */
  async markNotificationScheduled(
    notificationId: number,
  ): Promise<void> {
    const stored =
      await this.getScheduledNotificationIds();

    if (
      stored.includes(
        notificationId,
      )
    ) {
      return;
    }

    stored.push(
      notificationId,
    );

    await this.nStorage.set(
      this.keys.notification_state,
      stored,
    );
  }

  /**
   * Clears notification scheduling history.
   *
   * Used when the native queue is intentionally rebuilt, such as
   * enrollment or explicit study recovery.
   */
  async clearScheduledNotificationIds():
    Promise<void> {
    await this.nStorage.remove(
      this.keys.notification_state,
    );

    await this.nStorage.remove(
      this.keys
        .notification_state_initialized,
    );
  }

  /**
   * Returns whether notification-state migration has already run.
   */
  async isNotificationStateInitialized():
    Promise<boolean> {
    const value =
      await this.nStorage.get(
        this.keys
          .notification_state_initialized,
      );

    return value === true;
  }

  /**
   * Marks notification scheduling state as initialized.
   */
  async markNotificationStateInitialized():
    Promise<void> {
    await this.nStorage.set(
      this.keys
        .notification_state_initialized,
      true,
    );
  }
}