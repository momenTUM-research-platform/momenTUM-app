import { TestBed } from '@angular/core/testing';
import { BarcodeService } from './barcode.service';

describe('BarcodeService', () => {
  let service: BarcodeService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(BarcodeService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('should reject when barcode scanning is unavailable on web', async () => {
    await expectAsync(service.startScan()).toBeRejected();
  });
});