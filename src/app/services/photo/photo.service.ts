import { Injectable } from '@angular/core';
import {
  Camera,
  CameraResultType,
  CameraSource,
  Photo,
} from '@capacitor/camera';
import { Filesystem, Directory } from '@capacitor/filesystem';


@Injectable({
  providedIn: 'root',
})
export class PhotoService {
  constructor() {}

  async deletePhoto(question: any) {
    if (question.model) {
      try {
        await Filesystem.deleteFile({
          path: question.model,
          directory: Directory.Data,
        });
        question.model = null;
      } catch (error) {
        console.error('Error deleting photo:', error);
      }
    }
  }

  async takePhoto(): Promise<Photo | null> {
    try {
      const photo: Photo = await Camera.getPhoto({
        resultType: CameraResultType.Base64,
        source: CameraSource.Camera,
        quality: 60,
        width: 1280,
        correctOrientation: true,
      });
  
      if (photo.base64String) {
        const estimatedBytes =
          Math.ceil(photo.base64String.length * 3 / 4);
  
        console.log(
          '[PhotoService] Captured photo size:',
          Math.round(estimatedBytes / 1024),
          'KB'
        );
      }
  
      return photo;
    } catch (error) {
      console.error('Error taking photo:', error);
      return null;
    }
  }
}
