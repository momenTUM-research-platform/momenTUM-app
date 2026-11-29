export type EventType =
  | 'enrolled'
  | 'notification_scheduled'
  | 'notification_delivered'
  | 'notification_tapped'
  | 'module_visible'
  | 'module_opened'
  | 'module_submitted'
  | 'unenrolled'
  | 'study_progress_recovered'

  export interface TrackingEvent {
    event_type: EventType;
    user_id: string;
    study_id: string;
    timestamp: string;
  
    timezone?: string;
  
    task_id?: string;
    module_id?: string;
    metadata?: Record<string, unknown>;
  }