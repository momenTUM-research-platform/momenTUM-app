import { Component } from '@angular/core';
import { NavigationExtras } from '@angular/router';
import { NavController } from '@ionic/angular';
import { BarcodeService } from '../../services/barcode/barcode.service';

@Component({
  selector: 'app-scanner',
  templateUrl: './scanner.page.html',
  styleUrls: ['./scanner.page.scss'],
})
export class ScannerPage {
  constructor(
    private barcodeService: BarcodeService,
    private navController: NavController
  ) {}

  async ionViewWillEnter(): Promise<void> {
    try {
      const result = await this.barcodeService.startScan();

      if (!result.hasContent) {
        await this.navController.navigateRoot('/');
        return;
      }

      const navigationExtras: NavigationExtras = {
        state: {
          qrURL: result.content,
        },
      };

      await this.navController.navigateRoot('/', navigationExtras);
    } catch (error) {
      console.error('Barcode scanning failed:', error);
      await this.navController.navigateRoot('/');
    }
  }

  async ionViewWillLeave(): Promise<void> {
    await this.barcodeService.stopScan();
  }
}