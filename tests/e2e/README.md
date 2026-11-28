AirQR browser validation

Run npm run test:e2e from a checkout with access to the AirQR Firebase web project.

The runner resolves the public Firebase Web App configuration from the deployed site when FIREBASE_API_KEY and FIREBASE_APP_ID are not set already. These are client-side Firebase configuration values, not service-account credentials.

The suite checks responsive desktop and iPhone-sized layouts, decodes the generated table QR image, opens the decoded destination in a separate phone-sized browser context, creates temporary synthetic owner and waiter accounts, verifies guest ordering and staff/owner live updates, and settles a test cash bill.

The temporary restaurant is removed through the owner UI and the synthetic Auth accounts are deleted through the Identity Toolkit REST API. No real payment is sent. The full Firebase workflow runs once on desktop Chromium; the guest browser context uses a mobile viewport and touch emulation.
