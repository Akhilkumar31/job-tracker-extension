// config.js
// Single source of truth for your backend + app URLs.
// IMPORTANT: no const/let here, to avoid conflicts with content-script.js.

(function () {
    // Backend API base URL
    window.JOB_TRACKER_API_BASE = "http://localhost:8080";
  
    // Frontend app URL (if you need to open it from the extension)
    window.JOB_TRACKER_APP_URL = "http://localhost:5173/";
  })();
  