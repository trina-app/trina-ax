// Where an owner or admin gets an authenticator app for the admin step-up (web/src/components/stepup/AuthenticatorSetup.tsx):
// Google Authenticator in each store, as plain links (no store badges or logos). Another company's app, so not in
// APP_DOWNLOADS (this product's own apps).
export const AUTHENTICATOR_STORE_LINKS = {
  appStore: 'https://apps.apple.com/app/google-authenticator/id388497605',
  googlePlay: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2',
} as const
