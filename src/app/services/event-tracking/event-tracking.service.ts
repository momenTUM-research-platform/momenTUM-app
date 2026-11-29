import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { lastValueFrom } from 'rxjs';

import {
  EventType,
  TrackingEvent,
} from 'src/app/interfaces/tracking-event';
import { StorageService } from '../storage/storage.service';

interface TrackEventContext {
  task_id?: string;
  module_id?: string;
  metadata?: Record<string, unknown>;
}

@Injectable({
  providedIn: 'root',
})
export class EventTrackingService {
  constructor(
    private readonly storage: StorageService,
    private readonly httpClient: HttpClient,
  ) {}

  /**
   * Sends a tracking event to the study server.
   * Failed uploads are stored locally and can be retried later.
   */
  async track(
    eventType: EventType,
    context: TrackEventContext = {},
  ): Promise<void> {
    const study = await this.storage.getStudy();
    const userId = await this.storage.getUuid();

    if (!study || !userId) {
      console.warn(
        '[EventTracking] Event skipped because study or user ID is missing',
        eventType,
      );
      return;
    }

    const event: TrackingEvent = {
      event_type: eventType,
      user_id: userId,
      study_id: study.properties.study_id,
      timestamp: new Date().toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };

    if (context.task_id) {
      event.task_id = context.task_id;
    }

    if (context.module_id) {
      event.module_id = context.module_id;
    }

    if (context.metadata) {
      event.metadata = context.metadata;
    }

    try {
      await this.postEvent(event);

      console.log(
        '[EventTracking] Event uploaded:',
        event.event_type,
      );
    } catch (error) {
      console.warn(
        '[EventTracking] Event upload failed; saving locally',
        event.event_type,
        error,
      );

      await this.storage.saveTrackingEvent(event);
    }
  }

  /**
   * Retries all locally stored tracking events.
   * Successfully uploaded events are removed from the pending queue.
   */
  async uploadPendingEvents(): Promise<void> {
    const pendingEvents =
      await this.storage.getPendingTrackingEvents();

    if (!pendingEvents.length) {
      return;
    }

    const failedEvents: TrackingEvent[] = [];

    for (const event of pendingEvents) {
      try {
        await this.postEvent(event);

        console.log(
          '[EventTracking] Pending event uploaded:',
          event.event_type,
        );
      } catch (error) {
        console.warn(
          '[EventTracking] Pending event upload failed:',
          event.event_type,
          error,
        );

        failedEvents.push(event);
      }
    }

    await this.storage.setPendingTrackingEvents(
      failedEvents,
    );
  }

  /**
   * Posts a tracking event to the configured study server.
   */
  private async postEvent(
    event: TrackingEvent,
  ): Promise<void> {
    const study = await this.storage.getStudy();

    if (!study) {
      throw new Error('NoStudyFound');
    }

    const baseUrl =
      study.properties.post_url.replace(/\/+$/, '');

    const url = `${baseUrl}/event`;

    await lastValueFrom(
      this.httpClient.post(url, event),
    );
  }
}