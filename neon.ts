import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: true,
  aiGateway: true,
  preview: {
    realtime: {
      allowedOrigins: [
        "https://airqr-three.vercel.app",
        "https://airqr-9pwwvqod6-anthonynagar1122-7962s-projects.vercel.app",
        "http://localhost:5173"
      ]
    }
  },
  functions: {
    airqr: {
      name: "AirQR Restaurant API",
      source: "./functions/src/index.ts"
    }
  },
  buckets: {
    uploads: { access: "private" },
    "menu-images": { access: "public_read" }
  },
  triggers: {
    processGuestRequests: {
      type: "schedule",
      function: "airqr",
      cron: "* * * * *",
      functionPath: "/api/jobs/process-requests"
    }
  },
  branch: (branch) => branch.isDefault ? {} : (!branch.exists ? { ttl: "7d" } : {})
});
