import {
  ComponentFixture,
  TestBed,
  waitForAsync,
} from '@angular/core/testing';
import { IonicModule, NavController } from '@ionic/angular';

import { ScannerPage } from './scanner.page';
import { BarcodeService } from '../../services/barcode/barcode.service';

describe('ScannerPage', () => {
  let component: ScannerPage;
  let fixture: ComponentFixture<ScannerPage>;
  let barcodeService: BarcodeService;
  let navController: NavController;

  beforeEach(waitForAsync(() => {
    TestBed.configureTestingModule({
      declarations: [ScannerPage],
      imports: [IonicModule.forRoot()],
      providers: [BarcodeService, NavController],
    }).compileComponents();

    fixture = TestBed.createComponent(ScannerPage);
    component = fixture.componentInstance;

    barcodeService = TestBed.inject(BarcodeService);
    navController = TestBed.inject(NavController);

    fixture.detectChanges();
  }));

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should scan and navigate with the scanned content', async () => {
    const spyStartScan = spyOn(
      barcodeService,
      'startScan'
    ).and.resolveTo({
      hasContent: true,
      content: 'https://example.com/study',
    });

    const spyNavigateRoot = spyOn(
      navController,
      'navigateRoot'
    ).and.resolveTo(true);

    await component.ionViewWillEnter();

    expect(spyStartScan).toHaveBeenCalledTimes(1);
    expect(spyNavigateRoot).toHaveBeenCalledWith(
      '/',
      jasmine.objectContaining({
        state: {
          qrURL: 'https://example.com/study',
        },
      })
    );
  });

  it('should navigate home when no content was scanned', async () => {
    spyOn(barcodeService, 'startScan').and.resolveTo({
      hasContent: false,
      content: '',
    });

    const spyNavigateRoot = spyOn(
      navController,
      'navigateRoot'
    ).and.resolveTo(true);

    await component.ionViewWillEnter();

    expect(spyNavigateRoot).toHaveBeenCalledWith('/');
  });

  it('should stop scanning when leaving the page', async () => {
    const spyStopScan = spyOn(
      barcodeService,
      'stopScan'
    ).and.resolveTo();

    await component.ionViewWillLeave();

    expect(spyStopScan).toHaveBeenCalledTimes(1);
  });
});