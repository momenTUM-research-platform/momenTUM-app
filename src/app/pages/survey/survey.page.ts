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
  Question,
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

interface NormalizedOption {
  text: string;
  checked: boolean;
  code: string;
  plain: string;
  safeHtml: SafeHtml;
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

  private static readonly PARTICIPANT_ID_CONFIRMATION_PREFIX =
    'participant_id_p';

  private static readonly LEGACY_PARTICIPANT_ID_QUESTION_IDS =
    new Set<string>([
      '7uslb44zkd7bybb6',
      'participant_id_7uslb4',
    ]);

  private readonly frameMessageHandler = (event: MessageEvent): void => {
    const data = event.data;

    if (
      !data ||
      typeof data !== 'object' ||
      !Object.prototype.hasOwnProperty.call(data, 'frameHeight') ||
      typeof data.url !== 'string' ||
      typeof data.frameHeight !== 'number'
    ) {
      return;
    }

    const selector = `iframe[src^="${data.url}"]`;
    const iframe = document.querySelector(selector) as HTMLElement | null;

    if (!iframe) {
      return;
    }

    iframe.style.height = `${data.frameHeight + 10}px`;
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
  ) {}

  async ngOnInit(): Promise<void> {
    window.addEventListener('message', this.frameMessageHandler);

    const taskId = this.route.snapshot.paramMap.get('task_id');

    if (!taskId) {
      await this.handleUnavailableTask(
        'This questionnaire could not be opened. Please return to the home screen and try again.',
      );
      return;
    }

    this.task_id = taskId;

    const task = await this.storage.getTaskByID(this.task_id);

    if (!task) {
      console.error('[SurveyPage] Task not found:', this.task_id);

      await this.handleUnavailableTask(
        'This questionnaire could not be opened. Please return to the home screen and try again.',
      );
      return;
    }

    this.task_index = task.index;

    const todos = await this.studyTasksService.getToDos();
    const taskAvailable = todos.some(
      (todo) => todo.task_id === this.task_id,
    );

    if (!taskAvailable) {
      await this.handleUnavailableTask(
        'This task had a time limit and is no longer available.',
      );
      return;
    }

    const module = await this.storage.getModuleByID(task.uuid);

    if (!module) {
      console.error('[SurveyPage] Module not found:', task.uuid);

      await this.handleUnavailableTask(
        'This questionnaire could not be loaded. Please return to the home screen and try again.',
      );
      return;
    }

    this.survey = module.params as Survey;

    this.prepareSurvey();
    this.loaded = true;

    await SplashScreen.hide();
  }

  ngOnDestroy(): void {
    window.removeEventListener('message', this.frameMessageHandler);
  }

  back(): void {
    if (this.sectionIndex === 0) {
      void this.navController.navigateRoot('/');
      return;
    }

    this.ngZone.run(() => {
      this.sectionIndex--;
      this.updateSectionName();
    });
  }

  setAnswer(question: Question): void {
    let answer = question.model;

    this.clearQuestionError(question);

    if (this.isNumericTextQuestion(question)) {
      const raw = (answer ?? '').toString().trim();

      if (!this.validateNumericAnswer(question, raw)) {
        return;
      }

      // Preserve the original string so values such as "001" remain unchanged.
      answer = raw;
    }

    question.model = answer;
    question.response = answer;
    question.hideError = true;

    this.toggleDynamicQuestions(question);
  }

  changeCheckStatus(option: any, question: Question): void {
    const selectedCodes = (question.response || '')
      .toString()
      .split(';')
      .map((value) => value.trim())
      .filter(Boolean);

    const code = String(option.code);
    const index = selectedCodes.indexOf(code);

    if (index >= 0) {
      selectedCodes.splice(index, 1);
    } else {
      selectedCodes.push(code);
    }

    question.response = selectedCodes.join(';');
    question.hideError = true;
  }

  async takePhoto(question: any): Promise<void> {
    try {
      const savedPhoto = await this.photoService.takePhoto();

      if (!savedPhoto) {
        return;
      }

      question.model =
        `data:image/jpeg;base64,${savedPhoto.base64String}`;

      this.setAnswer(question);
    } catch (error) {
      console.error('[SurveyPage] Failed to take photo:', error);
    }
  }

  async deletePhoto(question: any): Promise<void> {
    await this.photoService.deletePhoto(question);
  }

  openExternalFile(url: string): void {
    if (!Capacitor.isNativePlatform()) {
      window.open(url, '_blank');
      return;
    }

    Browser.open({
      url,
      windowName: '_system',
    }).catch((error) => {
      console.error('[SurveyPage] Failed to open external file:', error);
    });
  }

  toggleDynamicQuestions(question: Question): void {
    for (const section of this.survey.sections) {
      for (const dependentQuestion of section.questions) {
        if ((dependentQuestion as any).hide_id !== question.id) {
          continue;
        }

        const hideValueMatches =
          (dependentQuestion as any).hide_value === question.response;

        const shouldHide =
          hideValueMatches === (dependentQuestion as any).hide_if;

        if (shouldHide) {
          this.hideQuestion(dependentQuestion);
        } else {
          dependentQuestion.hidden = false;
          this.toggleDynamicQuestions(dependentQuestion);
        }
      }
    }
  }

  async submit(): Promise<void> {
    if (this.checkErrors()) {
      await this.content.scrollToTop(500);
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

    const confirmationQuestion =
      this.findParticipantIdConfirmationQuestion();

    if (confirmationQuestion) {
      const confirmed =
        await this.confirmParticipantId(confirmationQuestion);

      if (!confirmed) {
        return;
      }

      await this.showStartTomorrowNotice();
    }

    await this.completeSurveyAndSend();
  }

  checkErrors(): boolean {
    const currentQuestions =
      this.survey.sections[this.sectionIndex].questions;

    let errorCount = 0;

    for (const question of currentQuestions) {
      const isNonResponseQuestion =
        question.type === 'instruction' ||
        question.type === 'media';

      const responseMissing =
        question.response === '' ||
        question.response === undefined ||
        question.response === null;

      const hasError =
        question.required &&
        !question.hidden &&
        !isNonResponseQuestion &&
        responseMissing;

      question.hideError = !hasError;

      if (hasError) {
        errorCount++;
      }
    }

    return errorCount > 0;
  }

  hideQuestion(question: Question): void {
    question.hidden = true;

    for (const section of this.survey.sections) {
      for (const dependentQuestion of section.questions) {
        if ((dependentQuestion as any).hide_id === question.id) {
          this.hideQuestion(dependentQuestion);
        }
      }
    }
  }

  shuffle<T>(array: T[]): T[] {
    let currentIndex = array.length;

    while (currentIndex > 0) {
      const randomIndex = Math.floor(
        Math.random() * currentIndex,
      );

      currentIndex--;

      const currentValue = array[currentIndex];
      array[currentIndex] = array[randomIndex];
      array[randomIndex] = currentValue;
    }

    return array;
  }

  async showToast(
    message: string,
    position: 'top' | 'bottom' | 'middle' = 'bottom',
  ): Promise<void> {
    const toast = await this.toastController.create({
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
    });

    try {
      await toast.present();
    } catch (error) {
      console.error('[SurveyPage] Failed to present toast:', error);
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
      this.survey.sections = this.shuffle(this.survey.sections);
    }

    for (const section of this.survey.sections) {
      if (section.shuffle) {
        section.questions = this.shuffle(section.questions);
      }
    }
  }

  private setupQuestionVariables(): void {
    if (!this.survey.sections) {
      return;
    }

    for (const section of this.survey.sections) {
      for (const question of section.questions) {
        question.response = '';
        question.model = '';
        question.hideError = true;
        question.hidden = false;

        this.initializeQuestion(question);
      }
    }
  }

  private initializeQuestion(question: Question): void {
    if (question.type === 'datetime') {
      question.model = moment().format();
      return;
    }

    if (
      question.type === 'media' &&
      (
        question.subtype === 'audio' ||
        question.subtype === 'video'
      )
    ) {
      this.initializeMediaQuestion(question);
      return;
    }

    if (question.type === 'slider') {
      this.initializeSliderQuestion(question);
      return;
    }

    if (question.type === 'multi') {
      this.initializeMultiQuestion(question);
    }
  }

  private initializeMediaQuestion(question: Question): void {
    const mediaQuestion = question as any;

    question.safeurl =
      this.domSanitizer.bypassSecurityTrustResourceUrl(
        mediaQuestion.src,
      );

    if (question.subtype === 'video') {
      mediaQuestion.safethumb =
        this.domSanitizer.bypassSecurityTrustResourceUrl(
          mediaQuestion.thumb,
        );
    }
  }

  private initializeSliderQuestion(question: Question): void {
    const sliderQuestion = question as any;
    const min = sliderQuestion.min;
    const max = sliderQuestion.max;
    const midpoint = min + (max - min) / 2;

    question.model = midpoint;
    sliderQuestion.value = midpoint;
  }

  private initializeMultiQuestion(question: Question): void {
    const multiQuestion = question as any;
    const normalizedOptions: NormalizedOption[] = [];

    const options = multiQuestion.options || [];

    for (let index = 0; index < options.length; index++) {
      normalizedOptions.push(
        this.normalizeOption(
          String(options[index]),
          index + 1,
        ),
      );
    }

    multiQuestion.optionsChecked = multiQuestion.shuffle
      ? this.shuffle(normalizedOptions)
      : normalizedOptions;

    if (!multiQuestion.radio) {
      question.response = '';
    }
  }

  private applyRandomQuestionGroups(): void {
    const groups = new Map<string, Question[]>();

    for (const section of this.survey.sections) {
      for (const question of section.questions) {
        if (!question.rand_group) {
          continue;
        }

        question.noToggle = true;

        const group = groups.get(question.rand_group) ?? [];
        group.push(question);
        groups.set(question.rand_group, group);
      }
    }

    for (const questions of groups.values()) {
      if (questions.length === 0) {
        continue;
      }

      const selectedQuestion =
        questions[Math.floor(Math.random() * questions.length)];

      for (const question of questions) {
        if (question === selectedQuestion) {
          question.noToggle = false;
          question.response = 1;
          continue;
        }

        question.hidden = true;

        delete (question as any).hide_id;
        delete (question as any).hide_value;
        delete (question as any).hide_if;
      }
    }
  }

  private initializeDynamicQuestionVisibility(): void {
    for (const section of this.survey.sections) {
      for (const question of section.questions) {
        this.toggleDynamicQuestions(question);
      }
    }
  }

  private normalizeOption(
    raw: string,
    position: number,
  ): NormalizedOption {
    const plain = this.stripHtmlAndCollapseWhitespace(raw);
    const numericPrefix = plain.match(/^\s*(-?\d+)/);
    const code = numericPrefix
      ? numericPrefix[1]
      : String(position);

    const containsHtml = /<\/?[a-z][\s\S]*>/i.test(raw);

    const html = containsHtml
      ? raw
      : `<div class="ema-opt"><span class="title">${plain}</span></div>`;

    return {
      text: raw,
      checked: false,
      code,
      plain,
      safeHtml:
        this.domSanitizer.bypassSecurityTrustHtml(html),
    };
  }

  private stripHtmlAndCollapseWhitespace(value: string): string {
    if (!value) {
      return '';
    }

    const container = document.createElement('div');
    container.innerHTML = value;

    const text =
      container.textContent ||
      container.innerText ||
      '';

    return text.replace(/\s+/g, ' ').trim();
  }

  private isNumericTextQuestion(
    question: Question,
  ): question is TextQuestion {
    return (
      question.type === 'text' &&
      (question as TextQuestion).subtype === 'numeric'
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
      this.requiresParticipantIdValidation(question) &&
      raw.length !== 3
    ) {
      this.setQuestionError(
        question,
        'Your participant ID must be exactly 3 digits (e.g. 001).',
      );
      return false;
    }

    const numericValue = Number(raw);

    if (
      question.min_value != null &&
      numericValue < question.min_value
    ) {
      this.setQuestionError(
        question,
        `Value must be ≥ ${question.min_value}.`,
      );
      return false;
    }

    if (
      question.max_value != null &&
      numericValue > question.max_value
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
    const role = (question as any).role;

    return (
      role === 'participant_id' ||
      SurveyPage.LEGACY_PARTICIPANT_ID_QUESTION_IDS.has(
        question.id,
      ) ||
      this.requiresParticipantIdConfirmation(question)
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
    for (const section of this.survey.sections) {
      for (const question of section.questions) {
        if (
          this.requiresParticipantIdConfirmation(question)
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
    question.errorMessage = message;
    question.response = '';
    question.hideError = false;
  }

  private clearQuestionError(question: Question): void {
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
    this.ngZone.run(() => {
      this.sectionIndex++;
      this.updateSectionName();
      void this.content.scrollToTop(0);
    });
  }

  private updateSectionName(): void {
    this.sectionName =
      this.survey.sections[this.sectionIndex]?.name ?? '';
  }

  private async confirmParticipantId(
    question: Question,
  ): Promise<boolean> {
    const enteredId = (
      question.response ||
      question.model ||
      ''
    )
      .toString()
      .trim();

    const message = enteredId
      ? `Please check that your participant ID is correct: ${enteredId}`
      : 'Please check that your participant ID is correct.';

    const alert = await this.alertController.create({
      header: 'Confirm your ID',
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
      backdropDismiss: false,
    });

    await alert.present();

    const result = await alert.onDidDismiss();
    return result.role === 'confirm';
  }

  private async showStartTomorrowNotice(): Promise<void> {
    const alert = await this.alertController.create({
      header: 'Thank you',
      message:
        'The questions will start tomorrow for 7 days.',
      buttons: ['OK'],
      backdropDismiss: false,
    });

    await alert.present();
    await alert.onDidDismiss();
  }

  private async completeSurveyAndSend(): Promise<void> {
    const task = await this.storage.getTaskByID(this.task_id);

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

    const responseTime = moment().format();
    const responseTimeMs = moment().valueOf();

    task.alert_time = moment(
      new Date(task.time).toISOString(),
    ).format();

    task.response_time = responseTime;
    task.response_time_ms = responseTimeMs;
    task.completed = true;

    const responses = this.collectSurveyResponses();
    task.responses = responses;

    const response: Response = {
      module_index: task.index,
      module_name: task.name,
      alert_time: task.alert_time,
      response_time: responseTime,
      response_time_in_ms: responseTimeMs,
      data: responses,
    };

    await this.surveyDataService.sendResponse(
      response,
      'survey_response',
    );

    await this.storage.saveTask(task);
    await this.notificationsService.setNext30Notifications(true);
    await this.navController.navigateRoot('/');
  }

  private collectSurveyResponses(): SurveyResponse {
    const responses: SurveyResponse = {};

    for (const section of this.survey.sections) {
      for (const question of section.questions) {
        responses[question.id] = question.response;
      }
    }

    return responses;
  }

  private async handleUnavailableTask(
    message: string,
  ): Promise<void> {
    await this.showToast(message, 'bottom');
    await this.navController.navigateRoot('/');
  }
}