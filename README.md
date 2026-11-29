# Neutron

Neutron is a browser-based distributed systems simulator. Generate an editable architecture with cloud Gemini, propose graph edits on-device with Gemini Nano in supported desktop Chrome, and compare simulated requests before and after a change. Run Chat explains results using the graph, applied edits, and run data. Both AI paths use Firebase AI Logic.

## Local setup

Use Node.js 22.12 or newer and npm.

```sh
npm ci
npm run dev
```

Open http://localhost:3000. Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` for verification.

## Projects and accounts

Open **Try the studio**, then choose **Projects** in the header. Guests can save to this browser, export a versioned JSON file, or import a project. Saved projects include the design, workflow drafts, layout, and conversation history. Run traces stay in the current session.

For account saves, use the same Firebase web app configuration as the AI integration. Enable Email/Password and Google under Authentication, add the app's hostname (including `localhost` for local testing) to Authorized domains, create a Cloud Firestore database, and deploy `firestore.rules` with the Firebase CLI (`firebase deploy --only firestore:rules --project YOUR_PROJECT_ID`). Set `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` to the web app's `authDomain` if it differs from `YOUR_PROJECT_ID.firebaseapp.com`. Use **Sign in** on the landing page or in the studio, then choose **Projects** and **Save project**. Sign in from another browser to verify that the project reopens.

## Firebase AI feasibility

1. In the Firebase console, create or select a project, enable Firebase AI Logic with the Gemini Developer API, and register a web app. Copy `.env.example` to `.env.local` and fill in the Firebase web app values. Use the Firebase web API key from the app configuration.
2. For the cloud test, register the web app for App Check with reCAPTCHA Enterprise and set `NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY` to the public score-based website key ID. Run `npm run dev` and open http://localhost:3000/ai-feasibility. Click **Send sample to cloud**, then register any generated localhost debug token shown in DevTools under App Check > Apps > Manage debug tokens. Retry after registration. Keep the debug token private.
3. On supported desktop Chrome, choose **Check local support** and then **Run local only**. If Chrome offers the model for download, let it finish online. Check that the response reports **Local** and the command passes validation.
4. Keep the page open, disconnect the network, switch the sample latency, and run locally again. Confirm that the new response reports **Local** and matches the new sample. Reconnect and verify the cloud response reports **Cloud** and passes validation. Compare the displayed inference timings after model setup.

See the [official Firebase web guide](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started) for Chrome requirements and App Check setup.
