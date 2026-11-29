import {
  ComponentFixture,
  TestBed,
  waitForAsync,
} from '@angular/core/testing';
import { convertToParamMap, ActivatedRoute } from '@angular/router';
import { RouterTestingModule } from '@angular/router/testing';
import {
  AlertController,
  IonicModule,
  IonContent,
  NavController,
  ToastController,
} from '@ionic/angular';
import { SafeHtml } from '@angular/platform-browser';

import {
  Question,
  Survey,
} from 'src/app/interfaces/study';

import { SurveyPage } from './survey.page';
import { DataService } from '../../services/data/data.service';
import { NotificationsService } from '../../services/notification/notifications.service';
import { PhotoService } from '../../services/photo/photo.service';
import { StorageService } from '../../services/storage/storage.service';
import { StudyTasksService } from '../../services/study-tasks/study-tasks.service';

describe('SurveyPage', () => {
  let component: SurveyPage;
  let fixture: ComponentFixture<SurveyPage>;

  let navController: jasmine.SpyObj<NavController>;
  let toastController: jasmine.SpyObj<ToastController>;
  let alertController: jasmine.SpyObj<AlertController>;
  let storageService: jasmine.SpyObj<StorageService>;
  let studyTasksService: jasmine.SpyObj<StudyTasksService>;
  let dataService: jasmine.SpyObj<DataService>;
  let photoService: jasmine.SpyObj<PhotoService>;
  let notificationsService: jasmine.SpyObj<NotificationsService>;

  const createQuestion = (
    overrides: Partial<Question> = {},
  ): Question => ({
    id: 'question-1',
    text: 'Test question',
    type: 'text',
    required: false,
    hide_id: '',
    hide_value: '',
    hide_if: false,
    response: '',
    model: '',
    hideError: true,
    hidden: false,
    ...overrides,
  });

  const createSurvey = (
    questions: Question[],
  ): Survey => ({
    type: 'survey',
    shuffle: false,
    submit_text: 'Submit',
    sections: [
      {
        id: 'section-1',
        name: 'Section 1',
        shuffle: false,
        questions: questions as Survey['sections'][number]['questions'],
      },
    ],
  });

  beforeEach(waitForAsync(() => {
    navController = jasmine.createSpyObj<NavController>(
      'NavController',
      ['navigateRoot'],
    );

    toastController = jasmine.createSpyObj<ToastController>(
      'ToastController',
      ['create'],
    );

    alertController = jasmine.createSpyObj<AlertController>(
      'AlertController',
      ['create'],
    );

    storageService = jasmine.createSpyObj<StorageService>(
      'StorageService',
      [
        'getTaskByID',
        'getModuleByID',
        'saveTask',
      ],
    );

    studyTasksService =
      jasmine.createSpyObj<StudyTasksService>(
        'StudyTasksService',
        ['getToDos'],
      );

    dataService = jasmine.createSpyObj<DataService>(
      'DataService',
      ['sendResponse'],
    );

    photoService = jasmine.createSpyObj<PhotoService>(
      'PhotoService',
      ['takePhoto', 'deletePhoto'],
    );

    notificationsService =
      jasmine.createSpyObj<NotificationsService>(
        'NotificationsService',
        ['setNext30Notifications'],
      );

    navController.navigateRoot.and.resolveTo(true);

    TestBed.configureTestingModule({
      declarations: [SurveyPage],
      imports: [
        IonicModule.forRoot(),
        RouterTestingModule,
      ],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap({
                task_id: 'task-1',
              }),
            },
          },
        },
        {
          provide: NavController,
          useValue: navController,
        },
        {
          provide: ToastController,
          useValue: toastController,
        },
        {
          provide: AlertController,
          useValue: alertController,
        },
        {
          provide: StorageService,
          useValue: storageService,
        },
        {
          provide: StudyTasksService,
          useValue: studyTasksService,
        },
        {
          provide: DataService,
          useValue: dataService,
        },
        {
          provide: PhotoService,
          useValue: photoService,
        },
        {
          provide: NotificationsService,
          useValue: notificationsService,
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SurveyPage);
    component = fixture.componentInstance;

    // Public methods that validate submissions use IonContent directly.
    component.content = jasmine.createSpyObj<IonContent>(
      'IonContent',
      ['scrollToTop'],
    );
  }));

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should navigate home when back is called on the first section', () => {
    component.sectionIndex = 0;

    component.back();

    expect(
      navController.navigateRoot,
    ).toHaveBeenCalledOnceWith('/');
  });

  it('should move to the previous section', () => {
    component.survey = {
      type: 'survey',
      shuffle: false,
      submit_text: 'Submit',
      sections: [
        {
          id: 'section-1',
          name: 'First section',
          shuffle: false,
          questions: [],
        },
        {
          id: 'section-2',
          name: 'Second section',
          shuffle: false,
          questions: [],
        },
      ],
    };

    component.sectionIndex = 1;
    component.sectionName = 'Second section';

    component.back();

    expect(component.sectionIndex).toBe(0);
    expect(component.sectionName).toBe('First section');
    expect(
      navController.navigateRoot,
    ).not.toHaveBeenCalled();
  });

  it('should copy the model value into the response', () => {
    const question = createQuestion({
      model: 'answer',
      response: '',
      hideError: false,
    });

    component.survey = createSurvey([question]);

    component.setAnswer(question);

    expect(question.response).toBe('answer');
    expect(question.hideError).toBeTrue();
    expect(question.errorMessage).toBe('');
  });

  it('should preserve leading zeroes in numeric responses', () => {
    const question = createQuestion({
      id: 'participant-id',
      type: 'text',
      role: 'participant_id',
      model: '001',
      response: '',
    });

    Object.assign(question, {
      subtype: 'numeric',
    });

    component.survey = createSurvey([question]);

    component.setAnswer(question);

    expect(question.response).toBe('001');
    expect(question.model).toBe('001');
    expect(question.hideError).toBeTrue();
  });

  it('should reject a participant ID that is not three digits', () => {
    const question = createQuestion({
      id: 'participant-id',
      type: 'text',
      role: 'participant_id',
      model: '12',
      response: '',
    });

    Object.assign(question, {
      subtype: 'numeric',
    });

    component.survey = createSurvey([question]);

    component.setAnswer(question);

    expect(question.response).toBe('');
    expect(question.hideError).toBeFalse();
    expect(question.errorMessage).toContain(
      'exactly 3 digits',
    );
  });

  it('should add a selected multi-choice option', () => {
    const question = createQuestion({
      type: 'multi',
      response: 'Apple',
      hideError: false,
    });

    const option = {
      text: 'Mango',
      checked: true,
      code: 'Mango',
      plain: 'Mango',
      safeHtml: '' as unknown as SafeHtml,
    };

    component.changeCheckStatus(option, question);

    expect(question.response).toBe('Apple;Mango');
    expect(question.hideError).toBeTrue();
  });

  it('should remove an already selected multi-choice option', () => {
    const question = createQuestion({
      type: 'multi',
      response: 'Apple;Mango',
    });

    const option = {
      text: 'Mango',
      checked: true,
      code: 'Mango',
      plain: 'Mango',
      safeHtml: '' as unknown as SafeHtml,
    };

    component.changeCheckStatus(option, question);

    expect(question.response).toBe('Apple');
  });

  it('should report an unanswered required question', () => {
    const question = createQuestion({
      required: true,
      response: '',
      hidden: false,
    });

    component.survey = createSurvey([question]);
    component.sectionIndex = 0;

    const hasErrors = component.checkErrors();

    expect(hasErrors).toBeTrue();
    expect(question.hideError).toBeFalse();
  });

  it('should ignore required media questions during validation', () => {
    const question = createQuestion({
      type: 'media',
      required: true,
      response: '',
      hidden: false,
    });

    Object.assign(question, {
      subtype: 'image',
      src: 'https://example.com/image.jpg',
      thumb: '',
    });

    component.survey = createSurvey([question]);
    component.sectionIndex = 0;

    const hasErrors = component.checkErrors();

    expect(hasErrors).toBeFalse();
    expect(question.hideError).toBeTrue();
  });

  it('should hide a dependent question when branching conditions match', () => {
    const controllingQuestion = createQuestion({
      id: 'controlling-question',
      response: 'yes',
    });

    const dependentQuestion = createQuestion({
      id: 'dependent-question',
      hide_id: 'controlling-question',
      hide_value: 'yes',
      hide_if: true,
      hidden: false,
    });

    component.survey = createSurvey([
      controllingQuestion,
      dependentQuestion,
    ]);

    component.toggleDynamicQuestions(
      controllingQuestion,
    );

    expect(dependentQuestion.hidden).toBeTrue();
  });

  it('should show a dependent question when branching conditions do not match', () => {
    const controllingQuestion = createQuestion({
      id: 'controlling-question',
      response: 'no',
    });

    const dependentQuestion = createQuestion({
      id: 'dependent-question',
      hide_id: 'controlling-question',
      hide_value: 'yes',
      hide_if: true,
      hidden: true,
    });

    component.survey = createSurvey([
      controllingQuestion,
      dependentQuestion,
    ]);

    component.toggleDynamicQuestions(
      controllingQuestion,
    );

    expect(dependentQuestion.hidden).toBeFalse();
  });

  it('should return all items when shuffling an array', () => {
    const original = [1, 2, 3, 4, 5];
    const result = component.shuffle([...original]);

    expect(result.length).toBe(original.length);
    expect([...result].sort()).toEqual(
      [...original].sort(),
    );
  });
});