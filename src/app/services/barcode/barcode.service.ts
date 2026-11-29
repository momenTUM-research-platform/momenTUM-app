import { Injectable } from '@angular/core';
import {
  CapacitorBarcodeScanner,
  CapacitorBarcodeScannerScanResult,
  CapacitorBarcodeScannerTypeHint,
} from '@capacitor/barcode-scanner';

export interface ScanResult {
  hasContent: boolean;
  content: string;
  format?: CapacitorBarcodeScannerTypeHint;
}

@Injectable({
  providedIn: 'root',
})
export class BarcodeService {
  public async startScan(): Promise<ScanResult> {
    const result: CapacitorBarcodeScannerScanResult =
      await CapacitorBarcodeScanner.scanBarcode({
        hint: CapacitorBarcodeScannerTypeHint.ALL,
        scanInstructions: 'Position the QR code inside the frame',
      });

    const content = result.ScanResult ?? '';

    if (content) {
      console.log('QR code scanner results: ' + content);
    }

    /*
     * Preserve the old result shape so the rest of the app
     * does not need to change.
     */
    return {
      hasContent: content.length > 0,
      content,
      format: result.format,
    };
  }

  public async stopScan(): Promise<void> {
    /*
     * The official scanner controls and closes its own native UI.
     * Kept to avoid breaking callers that still invoke stopScan().
     */
  }
}