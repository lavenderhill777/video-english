# Video English

Watch an English YouTube video with Turkish subtitles. Click a Turkish word to pause playback, see its English equivalent in context, and save it for review. The English transcript can be shown or hidden.

## Local development

1. Use Node.js 24 and run `npm ci`.
2. Copy `.env.example` to `.env` and fill in the settings described below.
3. Run `npm run dev` and open http://localhost:3000.
4. Run `npm run lint` and `npm run build` to check the application.

## Firebase and Gemini

- Create a Firebase project for Video English. Register a Web app, create a Firestore database, and enable Google and Email/Password in Authentication.
- Set `VITE_FIREBASE_CONFIG` to the Firebase Web app settings as single-line JSON. If using a named Firestore database, include `firestoreDatabaseId` in the JSON and set the same database in `firebase.json`.
- Set `VITE_OWNER_EMAIL` to your verified Firebase sign-in email. Replace `owner@example.com` in `firestore.rules` with the same lowercase email locally before deploying the rules. Deploy only to the new database with `firebase deploy --only firestore:rules --project YOUR_PROJECT_ID`. The owner can manage learner access through the app.
- Set `GEMINI_API_KEY` on the server to enable automatic translation, video transcription, and vocabulary lookups. Gemini usage is subject to the key's provider limits and billing settings.

## Render

Use a Node web service connected to this repository and branch `main`. Set the build command to `npm ci --include=dev && npm run build` and the start command to `npm start`. Set `NODE_ENV=production` and the three variables above in the Render dashboard, then save, rebuild, and deploy. Add the Render hostname to Firebase Authentication's authorized domains. You can check server availability at `/api/health`.

## Subtitle imports

Use English-only SRT/VTT cues to request Turkish translation. For already translated cues, enter each pair as `Türkçe | English`; this makes the language order explicit even when Turkish text has no diacritics.

```srt
1
00:00:01,000 --> 00:00:04,000
Bugün bir kitap okuyorum. | I am reading a book today.
```

Import a timed file to match the video. Plain bilingual lines are also accepted and receive approximate timings. Video availability, embeddability, and caption access depend on YouTube and the selected video.
