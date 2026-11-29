# momenTUM Mobile Application

momenTUM is an open-source mobile application for ecological momentary assessment (EMA) studies, developed at the Technical University of Munich. It is available for Android and iOS.

The app uses structured JSON study specifications to configure questionnaires, assessment tasks, and scheduling without requiring a separate application build for each study. It is part of the [momenTUM research platform](https://github.com/momenTUM-research-platform), alongside the Study Designer, backend services, and researcher dashboard.

## Features

- Study enrollment using QR codes, enrollment links, or study identifiers
- Dynamic rendering of survey modules, including text, numeric, date/time, slider, multiple-choice, media, and photo questions
- Conditional question visibility and required responses
- Absolute and enrollment-relative schedules, repeated assessments, randomized notification windows, and response timeouts
- Psychomotor vigilance task (PVT) modules
- Participant-facing progress visualizations
- Local storage and synchronization of responses with the study backend
- Activity tracking for enrollment, task interactions, submissions, and notifications
- Recovery of previous study progress using a participant identifier, for supported study configurations

Studies and their associated data are managed through the momenTUM backend. The mobile app retrieves study specifications, schedules assessment tasks, and sends completed responses and activity records to the configured server.

## Technology

- Angular 16
- Ionic 7
- Capacitor 8
- TypeScript
- Chart.js

Native Android and iOS projects are included in this repository.

## Development

### Prerequisites

- Node.js and npm
- Ionic CLI
- Android Studio and Android SDK for Android development
- macOS and Xcode for iOS development

### Installation

```bash
git clone https://github.com/momenTUM-research-platform/momenTUM-app.git
cd momenTUM-app
npm ci
```

Install the Ionic CLI if needed:

```bash
npm install -g @ionic/cli
```

### Run locally

Start the application in a browser:

```bash
ionic serve
```

A running backend with a valid study specification is required to test the complete enrollment and data collection workflow.

### Android

Open the existing Android project:

```bash
ionic build
npx cap sync android
npx cap open android
```

Build and run the application using Android Studio, or run it on a connected device or emulator:

```bash
npx cap run android
```

Android Studio and the Android SDK must be installed and configured.

### iOS

On macOS with Xcode installed:

```bash
ionic build
npx cap sync ios
npx cap open ios
```

Select a development team in Xcode and run the application on a simulator or physical device.

The `android/` and `ios/` directories are already part of the repository. There is no need to run `cap add` when setting up a fresh clone.

## Testing

Run Angular unit tests:

```bash
npm test
```

Run tests with code coverage:

```bash
npm test -- --watch=false --code-coverage
```

Run linting:

```bash
npm run lint
```

For Cypress end-to-end testing, start the development server and open Cypress in another terminal:

```bash
ionic serve
```

```bash
npm run cypress
```

Native functionality, including notifications, camera access, and local storage, should also be tested on Android or iOS devices.

## Related repositories

The [momenTUM GitHub organization](https://github.com/momenTUM-research-platform) contains the other platform components, including the Study Designer, researcher dashboard, backend, and deployment configuration.

## Software authors

Nataliia Petliak, Blen Assefa, Constantin Goeldel, and Marco Ma.

## Scientific contributors

Anna Biller, Lorna Caddick, Raahat Manrai, Daniel Smith, Duncan Swiffen, and Manuel Spitschan contributed to the broader research project.

## Attribution

The momenTUM mobile application builds upon [Schema](https://doi.org/10.1186/s12874-020-00973-5), an open-source platform developed by Adrian B. R. Shatte and Samantha J. Teague.

Shatte, A. B. R., & Teague, S. J. (2020). Schema: An open-source, distributed mobile platform for deploying mHealth research tools and interventions. *BMC Medical Research Methodology, 20*, 91. https://doi.org/10.1186/s12874-020-00973-5

## Citation

See [`CITATION.cff`](CITATION.cff) for software citation metadata.

## License

This repository is licensed under the GNU General Public License v3.0. See [`LICENSE`](LICENSE).