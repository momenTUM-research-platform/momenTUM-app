import { EmailComposer } from 'capacitor-email-composer';
import { Component } from '@angular/core';
import {
  NavController,
  AlertController,
} from '@ionic/angular';
import { NotificationsService } from '../../services/notification/notifications.service';
import { Browser } from '@capacitor/browser';
import * as moment from 'moment';
import { TranslateConfigService } from '../../translate-config.service';
import {
  DataService,
  StudyRecoveryCandidate,
} from '../../services/data/data.service';
import { StorageService } from '../../services/storage/storage.service';
import { Capacitor } from '@capacitor/core';
import { LoadingService } from 'src/app/services/loading/loading-service.service';
import { Study } from 'src/app/interfaces/study';
import { EventTrackingService } from '../../services/event-tracking/event-tracking.service';
import { StudyTasksService } from '../../services/study-tasks/study-tasks.service';

@Component({
  selector: 'app-settings',
  templateUrl: './settings.page.html',
  styleUrls: ['./settings.page.scss'],
})
export class SettingsPage {
  // stores the user's UUID
  uuid: string;

  // flag to track whether the user is in a study
  isEnrolled = false;

  // recovery is available only when the study defines
  // a question with role = "participant_id"
  canRecoverStudy = false;

  // flag to track whether notifications are enabled
  notificationsEnabled = true;

  // the current language of the device
  selectedLanguage: string;

  // store a reference to the study object
  // empty template used prior to loading data
  study: Study;

  constructor(
    private storage: StorageService,
    private navController: NavController,
    private alertController: AlertController,
    private notificationsService: NotificationsService,
    private translateConfigService: TranslateConfigService,
    private surveyDataService: DataService,
    private loadingService: LoadingService,
    private eventTracking: EventTrackingService,
    private studyTasksService: StudyTasksService,
  ) {
    // get the default language of the device
    this.selectedLanguage =
      this.translateConfigService.getDefaultLanguage() ||
      'en';
  }

  /**
   * Angular component lifecycle method:
   * [Docs](https://angular.io/guide/lifecycle-hooks).
   */
  async ionViewWillEnter(): Promise<void> {
    this.isEnrolled = false;
    this.canRecoverStudy = false;

    this.study =
      await this.storage.getStudy();

    this.uuid =
      await this.storage.getUuid();

    if (this.study === null) {
      this.isEnrolled = false;
      return;
    }

    this.isEnrolled = true;

    this.canRecoverStudy =
      this.study.modules?.some(
        (module) =>
          module.params.type === 'survey' &&
          module.params.sections?.some(
            (section) =>
              section.questions?.some(
                (question) =>
                  question.role ===
                  'participant_id',
              ),
          ),
      ) ?? false;

    const notificationsEnabled =
      await this.storage.notificationsEnabled();

    if (
      notificationsEnabled === null
    ) {
      this.notificationsEnabled = false;
    } else {
      this.notificationsEnabled =
        notificationsEnabled;
    }
  }

  /**
   * Display a dialog to withdraw from the study.
   */
  async withdrawFromStudy(): Promise<void> {
    const alert =
      await this.alertController.create({
        header: 'Are you sure?',
        message:
          'Please only end when you are no longer receiving the survey notifications.',
        buttons: [
          {
            text: 'Cancel',
            role: 'cancel',
          },
          {
            text: 'End',
            handler: async () => {
              await this.loadingService.present(
                'Ending...',
              );

              try {
                await this.surveyDataService.uploadPendingData(
                  'log',
                );

                await this.surveyDataService.uploadPendingData(
                  'response',
                );
              } catch (error) {
                console.warn(
                  '[SettingsPage] Failed to upload pending data before unenrolment',
                  error,
                );
              }

              await this.eventTracking.track(
                'unenrolled',
                {
                  metadata: {
                    platform:
                      Capacitor.getPlatform(),

                    reason:
                      'user_ended_ema',
                  },
                },
              );

              await this.notificationsService.cancelAll();

              await this.storage.clear();

              await this.loadingService.dismiss();

              await this.navController.navigateRoot(
                '/',
              );
            },
          },
        ],
      });

    await alert.present();
  }

  /**
   * Enables/disables the notifications.
   */
  async toggleNotifications(): Promise<void> {
    await this.storage.setNotificationsEnabled(
      this.notificationsEnabled,
    );

    await this.notificationsService
      .setNext30Notifications(
        false,
        'settings_changed',
      );
  }

  /**
   * Opens the support website for the current study in a web browser.
   *
   * @param support_url The current study's support website URL
   */
  openSupportURL(
    support_url: string,
  ) {
    if (
      Capacitor.isNativePlatform()
    ) {
      // Return a Promise resolved with the result of calling
      // the open method of the Browser object.
      return Browser.open({
        url: support_url,
        windowName: '_window',
      }).catch(
        (e) => {
          console.log(
            'ERROR in promise caught: settings.page.ts: Browser.open() threw: + ' +
              e,
          );
        },
      );
    } else {
      // Return a Promise resolved with the result of calling
      // the open method of the window object.
      return Promise.resolve(
        window.open(
          support_url,
          '_blank',
        ),
      );
    }
  }

  /**
   * Opens a new email addressed to the current study's support email address.
   *
   * @param support_email The current study's support email address
   * @param study_name The current study's name
   */
  openSupportEmail(
    support_email: string,
    study_name: string,
  ) {
    window.location.href =
      'mailto:' +
      support_email +
      '?subject=Support: ' +
      study_name;

    EmailComposer.open({
      to: [
        support_email,
      ],
      subject:
        'Support: ' +
        study_name,
    }).catch(
      (err) => {
        console.log(
          err,
        );
      },
    );
  }

  /*
   * TODO:
   * Recovery for studies using randomized conditions needs a server-side
   * source of truth for the participant's original condition.
   *
   * If local app state was lost, the original condition assignment may
   * also be lost. Recovery must not re-randomize the participant because
   * that could assign them to a different study condition.
   *
   * Current recovery is therefore restricted to studies without conditions.
   */

  /**
   * Looks up and restores a previous enrollment for the current study.
   *
   * Recovery is explicit:
   *
   * 1. Participant enters their study identifier.
   * 2. Backend returns matching historical enrollments.
   * 3. If multiple enrollments exist, participant selects one.
   * 4. Backend validates and returns recovery state for that enrollment.
   * 5. Local identity, schedule, completion state and notifications are rebuilt.
   */
  async findPreviousStudy(): Promise<void> {
    if (!this.study) {
      return;
    }

    /*
     * Condition recovery is not implemented yet.
     */
    if (
      this.study.properties.conditions
        ?.length > 0
    ) {
      const unsupported =
        await this.alertController.create({
          header:
            'Recovery unavailable',

          message:
            'Automatic study recovery is not currently available for studies using condition assignment. Please contact the study team.',

          buttons: [
            'OK',
          ],
        });

      await unsupported.present();
      return;
    }

    /*
     * Ask for the participant identifier used in the previous enrollment.
     */
    const inputAlert =
      await this.alertController.create({
        header:
          'Recover previous study progress',

        message:
          'Enter the participant ID you used for this study.',

        inputs: [
          {
            name:
              'participantId',

            type:
              'text',

            placeholder:
              'Participant ID',
          },
        ],

        buttons: [
          {
            text:
              'Cancel',

            role:
              'cancel',
          },
          {
            text:
              'Find',

            role:
              'confirm',
          },
        ],
      });

    await inputAlert.present();

    const inputResult =
      await inputAlert.onDidDismiss();

    if (
      inputResult.role !==
      'confirm'
    ) {
      return;
    }

    const participantId =
      String(
        inputResult.data
          ?.values
          ?.participantId ??
        '',
      ).trim();

    if (!participantId) {
      return;
    }

    /*
     * Step 1:
     * Look up historical enrollments.
     *
     * Lookup is read-only. No local state changes here.
     */
    await this.loadingService.present(
      'Looking for previous progress...',
    );

    let candidates:
      StudyRecoveryCandidate[];

    try {
      const lookup =
        await this.surveyDataService
          .lookupStudyRecovery(
            participantId,
          );

      candidates =
        lookup.candidates ??
        [];

    } catch (
      error: any
    ) {
      await this.loadingService.dismiss();

      console.warn(
        '[Recovery] Lookup failed',
        error,
      );

      const failed =
        await this.alertController.create({
          header:
            'Progress not found',

          message:
            error?.error?.detail ??
            'No previous study progress could be found for this participant ID.',

          buttons: [
            'OK',
          ],
        });

      await failed.present();
      return;
    }

    await this.loadingService.dismiss();

    if (
      !candidates.length
    ) {
      const failed =
        await this.alertController.create({
          header:
            'Progress not found',

          message:
            'No previous study progress could be found for this participant ID.',

          buttons: [
            'OK',
          ],
        });

      await failed.present();
      return;
    }

    /*
     * Step 2:
     * Determine which historical enrollment should be restored.
     *
     * If there is exactly one candidate, use it directly.
     *
     * If several historical UUIDs used the same participant identifier,
     * show their start dates and let the participant select the correct
     * enrollment rather than guessing.
     */
    let selectedCandidate:
      StudyRecoveryCandidate;

    if (
      candidates.length === 1
    ) {
      selectedCandidate =
        candidates[0];

    } else {
      const candidateAlert =
        await this.alertController.create({
          header:
            'Select previous study',

          message:
            `We found ${candidates.length} previous enrollments for this participant ID. Select the one you want to restore.`,

          inputs:
            candidates.map(
              (
                candidate,
                index,
              ) => ({
                type:
                  'radio' as const,

                label:
                  `Started ${new Date(
                    candidate.start_date,
                  ).toLocaleString()}`,

                value:
                  candidate.user_id,

                checked:
                  index === 0,
              }),
            ),

          buttons: [
            {
              text:
                'Cancel',

              role:
                'cancel',
            },
            {
              text:
                'Continue',

              role:
                'confirm',
            },
          ],
        });

      await candidateAlert.present();

      const candidateResult =
        await candidateAlert.onDidDismiss();

      if (
        candidateResult.role !==
        'confirm'
      ) {
        return;
      }

      const selectedUserId =
        String(
          candidateResult.data
            ?.values ??
          '',
        );

      selectedCandidate =
        candidates.find(
          (candidate) =>
            candidate.user_id ===
            selectedUserId,
        );

      if (
        !selectedCandidate
      ) {
        console.error(
          '[Recovery] Selected recovery candidate could not be resolved',
          selectedUserId,
        );

        const failed =
          await this.alertController.create({
            header:
              'Recovery failed',

            message:
              'The selected previous enrollment could not be resolved.',

            buttons: [
              'OK',
            ],
          });

        await failed.present();
        return;
      }
    }

    /*
     * Step 3:
     * Retrieve the full recovery payload for the selected enrollment.
     *
     * The backend verifies that the selected historical user ID really
     * belongs to this participant identifier.
     */
    await this.loadingService.present(
      'Loading previous progress...',
    );

    let recovery;

    try {
      recovery =
        await this.surveyDataService
          .recoverStudy(
            participantId,
            selectedCandidate.user_id,
          );

    } catch (
      error: any
    ) {
      await this.loadingService.dismiss();

      console.warn(
        '[Recovery] Failed to load selected enrollment',
        error,
      );

      const failed =
        await this.alertController.create({
          header:
            'Recovery failed',

          message:
            error?.error?.detail ??
            'The selected previous study progress could not be loaded.',

          buttons: [
            'OK',
          ],
        });

      await failed.present();
      return;
    }

    await this.loadingService.dismiss();

    /*
     * Step 4:
     * Explicit confirmation before changing local identity or schedule.
     */
    const recoveredDate =
      new Date(
        recovery.start_date,
      );

    const confirmation =
      await this.alertController.create({
        header:
          'Restore previous progress?',

        message:
          `Previous study progress was found from ${recoveredDate.toLocaleString()}. Restoring it will replace the current schedule on this device.`,

        buttons: [
          {
            text:
              'Cancel',

            role:
              'cancel',
          },
          {
            text:
              'Restore',

            role:
              'confirm',
          },
        ],
      });

    await confirmation.present();

    const confirmationResult =
      await confirmation.onDidDismiss();

    if (
      confirmationResult.role !==
      'confirm'
    ) {
      return;
    }

    /*
     * Step 5:
     * Apply recovery.
     */
    await this.loadingService.present(
      'Restoring previous progress...',
    );

    try {
      /*
       * Remove notifications generated by the temporary fresh enrollment.
       */
      await this.notificationsService
        .cancelAll();

      /*
       * Reset persistent notification scheduling history so the recovered
       * schedule can be built from scratch.
       */
      await this.storage
        .clearScheduledNotificationIds();

      /*
       * Restore the original participant identity.
       *
       * Responses and tracking events after this point use the historical
       * UUID rather than the temporary UUID created during re-enrollment.
       */
      await this.storage.setUuid(
        recovery.user_id,
      );

      /*
       * Restore the historical anchor used by relative schedules.
       */
      await this.storage.setEnrolmentDate(
        recoveredDate,
      );

      /*
       * Rebuild all generated tasks from the recovered enrollment date.
       */
      await this.studyTasksService
        .generateStudyTasks();

      /*
       * Restore one-off, non-expiring modules that were already completed.
       *
       * This is particularly important for persistent prerequisite modules
       * such as the participant-ID task.
       */
      await this.studyTasksService
        .restoreCompletedModules(
          recovery
            .completed_non_expiring_modules ??
            [],
        );

      /*
       * Restore individual completed occurrences of repeating/timed modules.
       *
       * Only the historical occurrences returned by the backend are marked
       * completed; future occurrences of the same module remain available.
       */
      await this.studyTasksService
        .restoreCompletedOccurrences(
          recovery
            .completed_occurrences ??
            [],
        );

      /*
       * Build a fresh native notification queue after task completion state
       * has been restored. This prevents completed historical occurrences
       * from being scheduled again.
       */
      await this.notificationsService
        .setNext30Notifications(
          false,
          'enrollment',
        );

      /*
       * Recovery is now complete.
       *
       * The restored UUID is already active, so this event is associated
       * with the historical participant rather than the temporary enrollment.
       */
      await this.eventTracking.track(
        'study_progress_recovered',
        {
          metadata: {
            platform:
              Capacitor.getPlatform(),

            recovered_start_date:
              recovery.start_date,

            completed_non_expiring_modules:
              recovery
                .completed_non_expiring_modules,

            completed_occurrences:
              recovery
                .completed_occurrences,
          },
        },
      );

      /*
       * Update Settings immediately without requiring the page to reload.
       */
      this.uuid =
        recovery.user_id;

      await this.loadingService.dismiss();

      const success =
        await this.alertController.create({
          header:
            'Study restored',

          message:
            'Your previous study progress has been restored.',

          buttons: [
            'OK',
          ],
        });

      await success.present();

      /*
       * Return to the home page so it reloads the regenerated task state.
       */
      await this.navController.navigateRoot(
        '/',
      );

    } catch (
      error
    ) {
      await this.loadingService.dismiss();

      console.error(
        '[Recovery] Restore failed',
        error,
      );

      const failed =
        await this.alertController.create({
          header:
            'Recovery failed',

          message:
            'The study could not be fully restored. Please contact the study team.',

          buttons: [
            'OK',
          ],
        });

      await failed.present();
    }
  }
}