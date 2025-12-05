// popup.js
// No login is handled inside the extension.
// It just opens the Job Tracker web app, which handles auth.
// The web app shares the logged-in token with the extension.

document.addEventListener("DOMContentLoaded", () => {
    const btn = document.getElementById("jt-open-app");
    if (!btn) return;
  
    btn.addEventListener("click", () => {
      try {
        if (
          typeof JOB_TRACKER_APP_URL === "string" &&
          JOB_TRACKER_APP_URL.length > 0
        ) {
          chrome.tabs.create({ url: JOB_TRACKER_APP_URL });
        } else {
          console.error("JOB_TRACKER_APP_URL is not set in config.js");
        }
      } catch (err) {
        console.error("Failed to open Job Tracker app from popup", err);
      }
    });
  });
  