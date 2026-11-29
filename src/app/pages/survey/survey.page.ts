import {
  Component,
  NgZone,
  OnDestroy,
  OnInit,
  ViewChild,
} from '@angular/core';
import {
  DomSanitizer,
  SafeHtml,
  SafeResourceUrl,
} from '@angular/platform-browser';
import { ActivatedRoute } from '@angular/router';
import {
  AlertController,
  IonContent,
  NavController,
  ToastController,
} from '@ionic/angular';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import * as moment from 'moment';

import {
  Media,
  Multi,
  Question,
  Slider,
  Survey,
  Text as TextQuestion,
} from 'src/app/interfaces/study';
import {
  Response,
  SurveyResponse,
} from 'src/app/interfaces/types';

import { DataService } from '../../services/data/data.service';
import { NotificationsService } from '../../services/notification/notifications.service';
import { PhotoService } from '../../services/photo/photo.service';
import { StorageService } from '../../services/storage/storage.service';
import { StudyTasksService } from '../../services/study-tasks/study-tasks.service';
import { EventTrackingService } from '../../services/event-tracking/event-tracking.service';

interface NormalizedOption {
  text: string;
  checked: boolean;
  code: string;
  plain: string;
  safeHtml: SafeHtml;
}

interface SectionDuration {
  section_index: number;
  section_id: string;
  section_name: string;
  duration_ms: number;
}

@Component({
  selector: 'app-survey',
  templateUrl: './survey.page.html',
  styleUrls: ['./survey.page.scss'],
})
export class SurveyPage implements OnInit, OnDestroy {
  @ViewChild(IonContent, { static: false })
  content!: IonContent;

  sectionIndex = 0;
  sectionName = '';

  survey!: Survey;
  task_id!: string;
  task_index!: number;
  loaded = false;

  photoUrl: SafeResourceUrl | null = null;

  private sectionStartedAt: number | null = null;
  private readonly sectionDurations = new Map<
    string,
    SectionDuration
  >();

  private static readonly PARTICIPANT_ID_CONFIRMATION_PREFIX =
    'participant_id_p';

  private static readonly LEGACY_PARTICIPANT_ID_QUESTION_IDS =
    new Set<string>([
      '7uslb44zkd7bybb6',
      'participant_id_7uslb4',
    ]);

  private readonly frameMessageHandler = (
    event: MessageEvent,
  ): void => {
    const data = event.data;

    if (
      !data ||
      typeof data !== 'object' ||
      !Object.prototype.hasOwnProperty.call(
        data,
        'frameHeight',
      ) ||
      typeof data.url !== 'string' ||
      typeof data.frameHeight !== 'number'
    ) {
      return;
    }

    const selector = `iframe[src^="${data.url}"]`;

    const iframe = document.querySelector(
      selector,
    ) as HTMLElement | null;

    if (!iframe) {
      return;
    }

    iframe.style.height =
      `${data.frameHeight + 10}px`;
    iframe.style.width = '99%';
  };

  constructor(
    private readonly route: ActivatedRoute,
    private readonly storage: StorageService,
    private readonly domSanitizer: DomSanitizer,
    private readonly navController: NavController,
    private readonly photoService: PhotoService,
    private readonly studyTasksService: StudyTasksService,
    private readonly surveyDataService: DataService,
    private readonly toastController: ToastController,
    private readonly alertController: AlertController,
    private readonly ngZone: NgZone,
    private readonly notificationsService: NotificationsService,
    private readonly eventTracking: EventTrackingService,
  ) {}

  async ngOnInit(): Promise<void> {
    window.addEventListener(
      'message',
      this.frameMessageHandler,
    );

    const taskId =
      this.route.snapshot.paramMap.get(
        'task_id',
      );

    if (!taskId) {
      await this.handleUnavailableTask(
        'This questionnaire could not be opened. Please return to the home screen and try again.',
      );
      return;
    }

    this.task_id = taskId;

    const task =
      await this.storage.getTaskByID(
        this.task_id,
      );

    if (!task) {
      console.error(
        '[SurveyPage] Task not found:',
        this.task_id,
      );

      await this.handleUnavailableTask(
        'This questionnaire could not be opened. Please return to the home screen and try again.',
      );
      return;
    }

    this.task_index = task.index;

    const todos =
      await this.studyTasksService.getToDos();

    const taskAvailable =
      todos.some(
        (todo) =>
          todo.task_id ===
          this.task_id,
      );

    if (!taskAvailable) {
      await this.handleUnavailableTask(
        'This task had a time limit and is no longer available.',
      );
      return;
    }

    const module =
      await this.storage.getModuleByID(
        task.uuid,
      );

    if (!module) {
      console.error(
        '[SurveyPage] Module not found:',
        task.uuid,
      );

      await this.handleUnavailableTask(
        'This questionnaire could not be loaded. Please return to the home screen and try again.',
      );
      return;
    }

    this.survey =
      module.params as Survey;

    this.prepareSurvey();
    this.loaded = true;

    const openedAt =
      Date.now();

    await this.storage.setModuleOpenedAt(
      this.task_id,
      openedAt,
    );

    void this.eventTracking.track(
      'module_opened',
      {
        task_id: this.task_id,
        module_id: task.uuid,
        metadata: {
          module_name: task.name,
          task_type: task.type,
          scheduled_at: task.time,
        },
      },
    );

    await SplashScreen.hide();

    this.startCurrentSectionTimer();
  }

  ngOnDestroy(): void {
    window.removeEventListener(
      'message',
      this.frameMessageHandler,
    );
  }

  back(): void {
    this.stopCurrentSectionTimer();

    if (this.sectionIndex === 0) {
      void this.navController.navigateRoot(
        '/',
      );
      return;
    }

    this.ngZone.run(() => {
      this.sectionIndex--;
      this.updateSectionName();
      this.startCurrentSectionTimer();
    });
  }

  setAnswer(
    question: Question,
  ): void {
    let answer =
      question.model;

    this.clearQuestionError(
      question,
    );

    if (
      this.isNumericTextQuestion(
        question,
      )
    ) {
      const raw =
        (answer ?? '')
          .toString()
          .trim();

      if (
        !this.validateNumericAnswer(
          question,
          raw,
        )
      ) {
        return;
      }

      // Keep the original text so identifiers such as "001"
      // are not converted to numbers.
      answer = raw;
    }

    question.model = answer;
    question.response = answer;
    question.hideError = true;

    this.toggleDynamicQuestions(
      question,
    );
  }

  changeCheckStatus(
    option: NormalizedOption,
    question: Question,
  ): void {
    const selectedCodes =
      (question.response || '')
        .toString()
        .split(';')
        .map(
          (value) =>
            value.trim(),
        )
        .filter(Boolean);

    const code =
      String(option.code);

    const index =
      selectedCodes.indexOf(
        code,
      );

    if (index >= 0) {
      selectedCodes.splice(
        index,
        1,
      );
    } else {
      selectedCodes.push(code);
    }

    question.response =
      selectedCodes.join(';');

    question.hideError = true;
  }

  async takePhoto(
    question: Question,
  ): Promise<void> {
    try {
      const savedPhoto =
        await this.photoService.takePhoto();

      if (!savedPhoto) {
        return;
      }

      question.model =
        `data:image/jpeg;base64,${savedPhoto.base64String}`;

      this.setAnswer(question);
    } catch (error) {
      console.error(
        '[SurveyPage] Failed to take photo:',
        error,
      );
    }
  }

  async deletePhoto(
    question: Question,
  ): Promise<void> {
    await this.photoService.deletePhoto(
      question,
    );
  }

  openExternalFile(
    url: string,
  ): void {
    if (
      !Capacitor.isNativePlatform()
    ) {
      window.open(
        url,
        '_blank',
      );
      return;
    }

    void Browser.open({
      url,
      windowName: '_system',
    }).catch((error) => {
      console.error(
        '[SurveyPage] Failed to open external file:',
        error,
      );
    });
  }

  toggleDynamicQuestions(
    question: Question,
  ): void {
    for (
      const section of
      this.survey.sections
    ) {
      for (
        const dependentQuestion of
        section.questions
      ) {
        if (
          dependentQuestion.hide_id !==
          question.id
        ) {
          continue;
        }

        const hideValueMatches =
          dependentQuestion.hide_value ===
          question.response;

        const shouldHide =
          hideValueMatches ===
          dependentQuestion.hide_if;

        if (shouldHide) {
          this.hideQuestion(
            dependentQuestion,
          );
        } else {
          dependentQuestion.hidden =
            false;

          this.toggleDynamicQuestions(
            dependentQuestion,
          );
        }
      }
    }
  }

  async submit(): Promise<void> {
    if (this.checkErrors()) {
      await this.content.scrollToTop(
        500,
      );

      await this.showToast(
        'You must answer all required (*) questions',
        'bottom',
      );

      return;
    }

    if (!this.isLastSection()) {
      this.goToNextSection();
      return;
    }

    // Stop timing the final questionnaire section before any
    // confirmation or informational dialogs are displayed.
    this.stopCurrentSectionTimer();

    const confirmationQuestion =
      this.findParticipantIdConfirmationQuestion();

    if (confirmationQuestion) {
      const confirmed =
        await this.confirmParticipantId(
          confirmationQuestion,
        );

      if (!confirmed) {
        // The participant remains on the current section,
        // so resume timing from this point.
        this.startCurrentSectionTimer();
        return;
      }

      await this.showStartTomorrowNotice();
    }

    await this.completeSurveyAndSend();
  }

  checkErrors(): boolean {
    const currentQuestions =
      this.survey.sections[
        this.sectionIndex
      ].questions;

    let errorCount = 0;

    for (
      const question of
      currentQuestions
    ) {
      const isNonResponseQuestion =
        question.type ===
          'instruction' ||
        question.type ===
          'media';

      const responseMissing =
        question.response === '' ||
        question.response ===
          undefined ||
        question.response === null;

      const hasError =
        question.required &&
        !question.hidden &&
        !isNonResponseQuestion &&
        responseMissing;

      question.hideError =
        !hasError;

      if (hasError) {
        errorCount++;
      }
    }

    return errorCount > 0;
  }

  hideQuestion(
    question: Question,
  ): void {
    question.hidden = true;

    for (
      const section of
      this.survey.sections
    ) {
      for (
        const dependentQuestion of
        section.questions
      ) {
        if (
          dependentQuestion.hide_id ===
          question.id
        ) {
          this.hideQuestion(
            dependentQuestion,
          );
        }
      }
    }
  }

  shuffle<T>(
    array: T[],
  ): T[] {
    let currentIndex =
      array.length;

    while (
      currentIndex > 0
    ) {
      const randomIndex =
        Math.floor(
          Math.random() *
            currentIndex,
        );

      currentIndex--;

      const currentValue =
        array[currentIndex];

      array[currentIndex] =
        array[randomIndex];

      array[randomIndex] =
        currentValue;
    }

    return array;
  }

  async showToast(
    message: string,
    position:
      | 'top'
      | 'bottom'
      | 'middle' =
      'bottom',
  ): Promise<void> {
    const toast =
      await this.toastController.create(
        {
          message,
          position,
          keyboardClose: true,
          color: 'danger',
          buttons: [
            {
              text: 'Dismiss',
              role: 'cancel',
            },
          ],
        },
      );

    try {
      await toast.present();
    } catch (error) {
      console.error(
        '[SurveyPage] Failed to present toast:',
        error,
      );
    }
  }

  private prepareSurvey(): void {
    this.shuffleSurveyContent();
    this.setupQuestionVariables();
    this.applyRandomQuestionGroups();
    this.initializeDynamicQuestionVisibility();

    this.sectionIndex = 0;
    this.updateSectionName();
  }

  private shuffleSurveyContent(): void {
    if (this.survey.shuffle) {
      this.survey.sections =
        this.shuffle(
          this.survey.sections,
        );
    }

    for (
      const section of
      this.survey.sections
    ) {
      if (section.shuffle) {
        section.questions =
          this.shuffle(
            section.questions,
          );
      }
    }
  }

  private setupQuestionVariables(): void {
    if (
      !this.survey.sections
    ) {
      return;
    }

    for (
      const section of
      this.survey.sections
    ) {
      for (
        const question of
        section.questions
      ) {
        question.response = '';
        question.model = '';
        question.hideError = true;
        question.hidden = false;

        this.initializeQuestion(
          question,
        );
      }
    }
  }

  private initializeQuestion(
    question: Question,
  ): void {
    if (
      question.type ===
      'datetime'
    ) {
      question.model =
        moment().format();
      return;
    }

    if (
      question.type ===
      'media'
    ) {
      const mediaQuestion =
        question as Media;

      if (
        mediaQuestion.subtype ===
          'audio' ||
        mediaQuestion.subtype ===
          'video'
      ) {
        this.initializeMediaQuestion(
          mediaQuestion,
        );
      }

      return;
    }

    if (
      question.type ===
      'slider'
    ) {
      this.initializeSliderQuestion(
        question as Slider,
      );
      return;
    }

    if (
      question.type ===
      'multi'
    ) {
      this.initializeMultiQuestion(
        question as Multi,
      );
    }
  }

  private initializeMediaQuestion(
    question: Media,
  ): void {
    question.safeurl =
      this.domSanitizer
        .bypassSecurityTrustResourceUrl(
          question.src,
        );

    if (
      question.subtype ===
      'video'
    ) {
      question.safethumb =
        this.domSanitizer
          .bypassSecurityTrustResourceUrl(
            question.thumb,
          );
    }
  }

  private initializeSliderQuestion(
    question: Slider,
  ): void {
    const midpoint =
      question.min +
      (question.max -
        question.min) /
        2;

    question.model = midpoint;
    question.value = midpoint;
  }

  private initializeMultiQuestion(
    question: Multi,
  ): void {
    const normalizedOptions:
      NormalizedOption[] = [];

    const options =
      question.options || [];

    for (
      let index = 0;
      index < options.length;
      index++
    ) {
      normalizedOptions.push(
        this.normalizeOption(
          String(
            options[index],
          ),
          index + 1,
        ),
      );
    }

    question.optionsChecked =
      question.shuffle
        ? this.shuffle(
            normalizedOptions,
          )
        : normalizedOptions;

    if (!question.radio) {
      question.response = '';
    }
  }

  private applyRandomQuestionGroups(): void {
    const groups =
      new Map<
        string,
        Question[]
      >();

    for (
      const section of
      this.survey.sections
    ) {
      for (
        const question of
        section.questions
      ) {
        if (
          !question.rand_group
        ) {
          continue;
        }

        question.noToggle = true;

        const group =
          groups.get(
            question.rand_group,
          ) ?? [];

        group.push(question);

        groups.set(
          question.rand_group,
          group,
        );
      }
    }

    for (
      const questions of
      groups.values()
    ) {
      if (
        questions.length ===
        0
      ) {
        continue;
      }

      const selectedQuestion =
        questions[
          Math.floor(
            Math.random() *
              questions.length,
          )
        ];

      for (
        const question of
        questions
      ) {
        if (
          question ===
          selectedQuestion
        ) {
          question.noToggle =
            false;

          question.response = 1;
          continue;
        }

        question.hidden = true;

        delete question.hide_id;
        delete question.hide_value;
        delete question.hide_if;
      }
    }
  }

  private initializeDynamicQuestionVisibility(): void {
    for (
      const section of
      this.survey.sections
    ) {
      for (
        const question of
        section.questions
      ) {
        this.toggleDynamicQuestions(
          question,
        );
      }
    }
  }

  private normalizeOption(
    raw: string,
    position: number,
  ): NormalizedOption {
    const plain =
      this.stripHtmlAndCollapseWhitespace(
        raw,
      );

    // Legacy studies may encode a response value explicitly at the
    // beginning of an option, e.g. "0 — No Anxiety" or "10 — Mania".
    // Numbers that are part of the answer text, such as "2-4 times"
    // or "10 or more", must not be interpreted as response codes.
    const codedPrefix =
      plain.match(
        /^\s*(-?\d+)\s+[—–-]\s+/,
      );

    const code =
      codedPrefix
        ? codedPrefix[1]
        : String(position);

    const containsHtml =
      /<\/?[a-z][\s\S]*>/i.test(
        raw,
      );

    const html =
      containsHtml
        ? raw
        : `<div class="ema-opt"><span class="title">${plain}</span></div>`;

    return {
      text: raw,
      checked: false,
      code,
      plain,
      safeHtml:
        this.domSanitizer
          .bypassSecurityTrustHtml(
            html,
          ),
    };
  }

  private stripHtmlAndCollapseWhitespace(
    value: string,
  ): string {
    if (!value) {
      return '';
    }

    const container =
      document.createElement(
        'div',
      );

    container.innerHTML =
      value;

    const text =
      container.textContent ||
      container.innerText ||
      '';

    return text
      .replace(
        /\s+/g,
        ' ',
      )
      .trim();
  }

  private isNumericTextQuestion(
    question: Question,
  ): question is TextQuestion {
    return (
      question.type ===
        'text' &&
      (
        question as TextQuestion
      ).subtype === 'numeric'
    );
  }

  private validateNumericAnswer(
    question: TextQuestion,
    raw: string,
  ): boolean {
    if (raw === '') {
      this.setQuestionError(
        question,
        'Please enter a number.',
      );
      return false;
    }

    if (!/^\d+$/.test(raw)) {
      this.setQuestionError(
        question,
        'Please enter digits only.',
      );
      return false;
    }

    if (
      this.requiresParticipantIdValidation(
        question,
      ) &&
      raw.length !== 3
    ) {
      this.setQuestionError(
        question,
        'Your participant ID must be exactly 3 digits (e.g. 001).',
      );
      return false;
    }

    const numericValue =
      Number(raw);

    if (
      question.min_value != null &&
      numericValue <
        question.min_value
    ) {
      this.setQuestionError(
        question,
        `Value must be ≥ ${question.min_value}.`,
      );
      return false;
    }

    if (
      question.max_value != null &&
      numericValue >
        question.max_value
    ) {
      this.setQuestionError(
        question,
        `Value must be ≤ ${question.max_value}.`,
      );
      return false;
    }

    return true;
  }

  private requiresParticipantIdValidation(
    question: Question,
  ): boolean {
    return (
      question.role ===
        'participant_id' ||
      SurveyPage
        .LEGACY_PARTICIPANT_ID_QUESTION_IDS
        .has(question.id) ||
      this.requiresParticipantIdConfirmation(
        question,
      )
    );
  }

  private requiresParticipantIdConfirmation(
    question: Question,
  ): boolean {
    return question.id.startsWith(
      SurveyPage.PARTICIPANT_ID_CONFIRMATION_PREFIX,
    );
  }

  private findParticipantIdConfirmationQuestion():
    Question | null {
    for (
      const section of
      this.survey.sections
    ) {
      for (
        const question of
        section.questions
      ) {
        if (
          this.requiresParticipantIdConfirmation(
            question,
          )
        ) {
          return question;
        }
      }
    }

    return null;
  }

  private setQuestionError(
    question: Question,
    message: string,
  ): void {
    question.errorMessage =
      message;

    question.response = '';
    question.hideError = false;
  }

  private clearQuestionError(
    question: Question,
  ): void {
    question.errorMessage = '';
    question.hideError = true;
  }

  private isLastSection(): boolean {
    return (
      this.sectionIndex + 1 ===
      this.survey.sections.length
    );
  }

  private goToNextSection(): void {
    this.stopCurrentSectionTimer();

    this.ngZone.run(() => {
      this.sectionIndex++;
      this.updateSectionName();
      this.startCurrentSectionTimer();

      void this.content.scrollToTop(
        0,
      );
    });
  }

  private updateSectionName(): void {
    this.sectionName =
      this.survey.sections[
        this.sectionIndex
      ]?.name ?? '';
  }

  private async confirmParticipantId(
    question: Question,
  ): Promise<boolean> {
    const enteredId =
      (
        question.response ||
        question.model ||
        ''
      )
        .toString()
        .trim();

    const message =
      enteredId
        ? `Please check that your participant ID is correct: ${enteredId}`
        : 'Please check that your participant ID is correct.';

    const alert =
      await this.alertController.create(
        {
          header:
            'Confirm your ID',
          message,
          buttons: [
            {
              text: 'No',
              role: 'cancel',
            },
            {
              text: 'Yes',
              role: 'confirm',
            },
          ],
          backdropDismiss:
            false,
        },
      );

    await alert.present();

    const result =
      await alert.onDidDismiss();

    return (
      result.role ===
      'confirm'
    );
  }

  private async showStartTomorrowNotice():
    Promise<void> {
    const alert =
      await this.alertController.create(
        {
          header: 'Thank you',
          message:
            'The questions will start tomorrow for 7 days.',
          buttons: ['OK'],
          backdropDismiss:
            false,
        },
      );

    await alert.present();
    await alert.onDidDismiss();
  }

  private async completeSurveyAndSend():
    Promise<void> {
    const task =
      await this.storage.getTaskByID(
        this.task_id,
      );

    if (!task) {
      console.error(
        '[SurveyPage] Task missing during submission:',
        this.task_id,
      );

      await this.showToast(
        'This questionnaire could not be submitted. Please return to the home screen and try again.',
        'bottom',
      );

      return;
    }

    /*
     * Capture which tasks are already unlocked before completing this task.
     *
     * This lets us distinguish:
     * - overdue tasks that were already available and have already had
     *   their catch-up notification;
     * - overdue tasks that become newly available because this task
     *   has just been completed.
     *
     * Only the second group should receive a new immediate notification.
     */
    const tasksBeforeCompletion =
      (await this.storage.getTasks()) ??
      [];

    const eligibleBeforeCompletion =
      new Set(
        tasksBeforeCompletion
          .filter(
            (candidate) =>
              !candidate.completed &&
              !candidate.hidden &&
              this.studyTasksService
                .checkTaskIsUnlocked(
                  candidate,
                  tasksBeforeCompletion,
                ),
          )
          .map(
            (candidate) =>
              String(
                candidate.task_id,
              ),
          ),
      );

    const responseTime =
      moment().format();

    const responseTimeMs =
      moment().valueOf();

    task.alert_time =
      moment(
        new Date(
          task.time,
        ).toISOString(),
      ).format();

    task.response_time =
      responseTime;

    task.response_time_ms =
      responseTimeMs;

    task.completed = true;

    const responses =
      this.collectSurveyResponses();

    task.responses =
      responses;

    const response: Response = {
      module_index:
        task.index,
      module_name:
        task.name,
      alert_time:
        task.alert_time,
      response_time:
        responseTime,
      response_time_in_ms:
        responseTimeMs,
      data:
        responses,
    };

    await this.surveyDataService.sendResponse(
      response,
      'survey_response',
    );

    await this.storage.saveTask(
      task,
    );

    /*
     * Re-evaluate task availability after saving completion.
     *
     * If a dependent task is already overdue but was locked before this
     * submission, it should receive an immediate catch-up notification.
     * Tasks that were already unlocked before submission are deliberately
     * excluded so their notifications are not fired a second time.
     */
    const tasksAfterCompletion =
      (await this.storage.getTasks()) ??
      [];

    const nowMs =
      Date.now();

    const newlyEligibleOverdueTaskIds =
      tasksAfterCompletion
        .filter(
          (candidate) => {
            if (
              candidate.completed ||
              candidate.hidden
            ) {
              return false;
            }

            if (
              eligibleBeforeCompletion.has(
                String(
                  candidate.task_id,
                ),
              )
            ) {
              return false;
            }

            if (
              !this.studyTasksService
                .checkTaskIsUnlocked(
                  candidate,
                  tasksAfterCompletion,
                )
            ) {
              return false;
            }

            const scheduledAt =
              new Date(
                candidate.time,
              ).getTime();

            if (
              Number.isNaN(
                scheduledAt,
              ) ||
              scheduledAt > nowMs
            ) {
              return false;
            }

            if (
              this.studyTasksService.isTaskExpired(
                candidate,
                nowMs,
              )
            ) {
              return false;
            }

            return true;
          },
        )
        .map(
          (candidate) =>
            String(
              candidate.task_id,
            ),
        );

    if (
      newlyEligibleOverdueTaskIds.length >
      0
    ) {
      console.log(
        '[SurveyPage] Newly unlocked overdue tasks:',
        newlyEligibleOverdueTaskIds,
      );
    }

    this.studyTasksService.notifyTasksChanged();

    const openedAt =
      await this.storage.getModuleOpenedAt(
        this.task_id,
      );

    const durationMs =
      openedAt !== null
        ? Math.max(
            0,
            Date.now() -
              openedAt,
          )
        : null;

    const sectionDurations =
      this.getSectionDurations();

    void this.eventTracking.track(
      'module_submitted',
      {
        task_id:
          this.task_id,
        module_id:
          task.uuid,
        metadata: {
          module_name:
            task.name,
          task_type:
            task.type,
          scheduled_at:
            task.time,
          duration_ms:
            durationMs,
          section_durations:
            sectionDurations,
        },
      },
    );

    await this.storage.clearModuleOpenedAt(
      this.task_id,
    );

    /*
     * Rebuild the queue after submission.
     *
     * Immediate catch-up notifications are limited to tasks that became
     * newly unlocked because of this submission. Existing overdue tasks
     * are not fired again.
     */
    await this.notificationsService.setNext30Notifications(
      newlyEligibleOverdueTaskIds.length >
        0,
      'module_submitted',
      newlyEligibleOverdueTaskIds,
    );

    await this.navController.navigateRoot(
      '/',
    );
  }

  private collectSurveyResponses():
    SurveyResponse {
    const responses:
      SurveyResponse = {};

    for (
      const section of
      this.survey.sections
    ) {
      for (
        const question of
        section.questions
      ) {
        responses[question.id] =
          question.response;
      }
    }

    return responses;
  }

  private async handleUnavailableTask(
    message: string,
  ): Promise<void> {
    await this.showToast(
      message,
      'bottom',
    );

    await this.navController.navigateRoot(
      '/',
    );
  }

  /**
   * Starts timing the section currently displayed to the participant.
   */
  private startCurrentSectionTimer(): void {
    if (
      !this.survey?.sections?.[
        this.sectionIndex
      ]
    ) {
      this.sectionStartedAt =
        null;
      return;
    }

    this.sectionStartedAt =
      Date.now();
  }

  /**
   * Stops timing the current section and adds the elapsed duration
   * to the accumulated duration for that section.
   *
   * Revisited sections are accumulated rather than overwritten.
   */
  private stopCurrentSectionTimer(): void {
    if (
      this.sectionStartedAt ===
      null
    ) {
      return;
    }

    const section =
      this.survey?.sections?.[
        this.sectionIndex
      ];

    if (!section) {
      this.sectionStartedAt =
        null;
      return;
    }

    const durationMs =
      Math.max(
        0,
        Date.now() -
          this.sectionStartedAt,
      );

    const existing =
      this.sectionDurations.get(
        section.id,
      );

    if (existing) {
      existing.duration_ms +=
        durationMs;
    } else {
      this.sectionDurations.set(
        section.id,
        {
          section_index:
            this.sectionIndex,
          section_id:
            section.id,
          section_name:
            section.name,
          duration_ms:
            durationMs,
        },
      );
    }

    this.sectionStartedAt =
      null;
  }

  /**
   * Returns accumulated section timing data for event tracking.
   */
  private getSectionDurations():
    SectionDuration[] {
    return Array.from(
      this.sectionDurations.values(),
    );
  }
}