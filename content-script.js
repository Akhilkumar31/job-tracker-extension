// ===============================
// Job Tracker - Content Script
// LinkedIn logic unchanged; improved Indeed only
// ===============================
(() => {
    if (window.__JT_CONTENT_LOADED__) {
      console.log("Job Tracker: content script already loaded");
      return;
    }
    window.__JT_CONTENT_LOADED__ = true;
  
    console.log("Job Tracker: content script loaded on", location.href);
  
    // ---------- 1) Receive JWT token from web app ----------
  
    window.addEventListener("message", (event) => {
      try {
        if (event.origin !== window.location.origin) return;
        const data = event.data;
        if (data && data.type === "JT_TOKEN_FROM_APP" && data.token) {
          if (chrome?.storage?.local) {
            chrome.storage.local.set({ jtToken: data.token }, () => {
              console.log("Job Tracker: token saved from web app");
            });
          }
        }
      } catch (err) {
        console.error("Job Tracker: error handling message event", err);
      }
    });
  
    // ---------- 2) Config / globals ----------
  
    const JOB_TRACKER_API_BASE =
      window.JOB_TRACKER_API_BASE && window.JOB_TRACKER_API_BASE.length
        ? window.JOB_TRACKER_API_BASE
        : "http://localhost:8080";
  
    const JOB_TRACKER_APP_URL =
      window.JOB_TRACKER_APP_URL && window.JOB_TRACKER_APP_URL.length
        ? window.JOB_TRACKER_APP_URL
        : "http://localhost:5173/";
  
    const JOB_KEYWORDS = [
      "job description",
      "responsibilities",
      "requirements",
      "what you will do",
      "role & responsibilities",
      "about the job",
      "apply now",
      "submit application",
      "full-time",
      "part-time",
      "contract",
      "experience",
      "qualifications",
      "job details",
      "skills"
    ];
  
    let overlaySuppressed = false;
    let loginWarningShown = false;
    let observerStarted = false;
    let mutationDebounce = null;
    let lastJobData = { company: "", role: "" };
  
    // ---------- 3) Styles (same dark UI that worked on LinkedIn) ----------
  
    function injectStyles() {
      if (document.getElementById("jt-style-tag")) return;
      const style = document.createElement("style");
      style.id = "jt-style-tag";
      style.textContent = `
        #jt-overlay-container {
          position: fixed;
          bottom: 16px;
          right: 16px;
          z-index: 2147483647;
          font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }
        #jt-overlay {
          background: #050716;
          color: #ffffff;
          border-radius: 12px;
          padding: 12px 14px;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
          width: 320px;
          max-width: 90vw;
          box-sizing: border-box;
          font-size: 13px;
        }
        #jt-overlay h2 {
          margin: 0;
          font-size: 14px;
          font-weight: 600;
          color: #ffffff;
        }
        #jt-header-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 4px;
        }
        #jt-header-controls {
          display: flex;
          align-items: center;
          gap: 4px;
        }
        #jt-wishlist-btn,
        #jt-minimize {
          background: transparent;
          border: none;
          color: #ffffff;
          cursor: pointer;
          padding: 4px 6px;
          border-radius: 999px;
          font-size: 14px;
        }
        #jt-wishlist-btn.jt-heart--active {
          color: #ff4b7a;
        }
        #jt-status-row {
          min-height: 16px;
          margin-bottom: 6px;
          font-size: 11px;
          opacity: 0.9;
          color: #d1d5db;
        }
        #jt-form-section {
          display: flex;
          flex-direction: column;
          gap: 6px;
          margin-bottom: 8px;
        }
        .jt-field-group {
          display: flex;
          flex-direction: column;
          gap: 2px;
        }
        #jt-overlay label {
          font-size: 11px;
          color: #9ca3af;
        }
        #jt-overlay input[type="text"],
        #jt-overlay textarea,
        #jt-overlay input[type="file"] {
          border-radius: 8px;
          border: 1px solid #374151;
          background: #0b1020;
          color: #f9fafb !important;
          padding: 6px 8px;
          font-size: 12px;
          box-sizing: border-box;
        }
        #jt-overlay input[type="text"]::placeholder,
        #jt-overlay textarea::placeholder {
          color: #6b7280;
        }
        #jt-overlay textarea {
          min-height: 44px;
          resize: vertical;
        }
        #jt-overlay-actions {
          display: flex;
          justify-content: flex-end;
          gap: 8px;
          margin-top: 4px;
        }
        #jt-overlay-actions button {
          border-radius: 999px;
          padding: 6px 12px;
          font-size: 12px;
          cursor: pointer;
          border: none;
        }
        #jt-cancel {
          background: transparent;
          color: #9ca3af;
        }
        #jt-save {
          background: #2563eb;
          color: #ffffff;
        }
        #jt-overlay-bubble {
          position: absolute;
          bottom: 8px;
          right: 8px;
          width: 36px;
          height: 36px;
          border-radius: 999px;
          border: none;
          display: none;
          align-items: center;
          justify-content: center;
          background: #111827;
          box-shadow: 0 4px 12px rgba(0,0,0,0.6);
          cursor: pointer;
          padding: 0;
        }
        #jt-overlay-bubble img {
          width: 20px;
          height: 20px;
          display: block;
        }
      `;
      document.head.appendChild(style);
    }
  
    // ---------- 4) Helpers ----------
  
    function getCurrentUrl() {
        try {
          const href = location.href || "";
          const host = (location.hostname || "").toLowerCase();
      
          // Non-Indeed sites (LinkedIn, org career sites, etc.)
          // keep the normal page URL.
          if (!host.includes("indeed")) {
            return href;
          }
      
          // ---------- INDEED-SPECIFIC URL LOGIC ----------
      
          const base =
            (location.origin && location.origin !== "null"
              ? location.origin
              : location.protocol + "//" + location.host) || "";
      
          // 1) Try to get a job id (jk) from the right pane, if present.
          try {
            const rightPane =
              document.querySelector(
                ".jobsearch-RightPane, [data-testid='jobsearch-RightPane'], #jobsearch-JobComponent-embeddedBody"
              ) || null;
      
            if (rightPane) {
              const jkEl = rightPane.querySelector("[data-jk]");
              const jk = jkEl && jkEl.getAttribute("data-jk");
              if (jk && jk.length > 5) {
                return `${base}/viewjob?jk=${jk}`;
              }
            }
          } catch (e) {
            console.log("Job Tracker: Indeed getCurrentUrl jk lookup failed", e);
          }
      
          // 2) Fallback: use anchors that look like real job links.
          let role = "";
          try {
            if (typeof extractJobDataFromPage === "function") {
              const job = extractJobDataFromPage();
              if (job && job.role) {
                role = String(job.role).trim().toLowerCase();
              }
            }
          } catch (e) {
            console.log(
              "Job Tracker: Indeed getCurrentUrl could not reuse extracted job data",
              e
            );
          }
      
          const anchors = Array.from(
            document.querySelectorAll(
              "a[data-jk], a.jcs-JobTitle, a[data-testid='jobTitle'], a[href*='viewjob'], a[href*='clk?jk=']"
            )
          );
      
          let bestUrl = null;
          let bestScore = -1;
      
          for (const a of anchors) {
            const rawHref = a.getAttribute("href") || "";
            if (!rawHref) continue;
      
            const hrefLower = rawHref.toLowerCase();
            if (
              !hrefLower.includes("viewjob") &&
              !hrefLower.includes("clk?jk=") &&
              !hrefLower.includes("rc/clk") &&
              !hrefLower.includes("pagead/clk")
            ) {
              continue;
            }
      
            // Prefer anchors with a data-jk so we can build a clean URL.
            const dataJk = a.getAttribute("data-jk") || "";
            const anchorText = (a.innerText || "").trim().toLowerCase();
      
            let score = 0;
      
            if (role && anchorText) {
              if (anchorText === role) {
                score += 4;
              } else if (
                anchorText.includes(role) ||
                role.includes(anchorText)
              ) {
                score += 3;
              }
            } else if (anchorText) {
              score += 1;
            }
      
            if (dataJk) {
              score += 2; // prefer canonical links
            }
      
            if (score > bestScore) {
              bestScore = score;
              if (dataJk) {
                bestUrl = `${base}/viewjob?jk=${dataJk}`;
              } else {
                bestUrl = rawHref;
              }
            }
          }
      
          if (bestUrl) {
            try {
              return new URL(bestUrl, href).toString();
            } catch {
              return bestUrl;
            }
          }
      
          // 3) Absolute fallback – just use the current page URL.
          return href;
        } catch (e) {
          console.log(
            "Job Tracker: getCurrentUrl failed, falling back to location.href",
            e
          );
          try {
            return location.href || "";
          } catch {
            return "";
          }
        }
      }
      
      
      
      
  
    function looksLikeJobPage() {
      if (!document.body) return false;
      const bodyText = (document.body.innerText || "").toLowerCase();
      if (!bodyText) return false;
  
      let matches = 0;
      for (const kw of JOB_KEYWORDS) {
        if (bodyText.includes(kw)) {
          matches++;
          if (matches >= 3) break;
        }
      }
  
      let hasApply = false;
      for (const el of document.querySelectorAll("a, button")) {
        const txt = (el.innerText || "").toLowerCase();
        if (!txt) continue;
        if (txt.includes("apply") && !txt.includes("apply filters")) {
          hasApply = true;
          break;
        }
      }
  
      const url = location.href.toLowerCase();
      const urlHints =
        url.includes("jobs") ||
        url.includes("/job/") ||
        url.includes("viewjob") ||
        url.includes("careers") ||
        url.includes("position");
  
      return (matches >= 2 && (urlHints || hasApply)) || matches >= 4;
    }
  
    // ---------- 5) INDEED ONLY – improved extractor ----------
  
    // 5.1 Try <script type="application/ld+json"> JobPosting
    function extractIndeedFromStructuredData() {
      try {
        const host = location.hostname.toLowerCase();
        if (!host.includes("indeed")) return null;
  
        const scripts = document.querySelectorAll("script[type='application/ld+json']");
        for (const s of scripts) {
          const txt = (s.textContent || "").trim();
          if (!txt) continue;
          let json;
          try {
            json = JSON.parse(txt);
          } catch {
            continue;
          }
  
          const candidates = [];
  
          function walk(obj) {
            if (!obj || typeof obj !== "object") return;
            if (Array.isArray(obj)) {
              obj.forEach(walk);
              return;
            }
            const t = obj["@type"];
            const isJob =
              (typeof t === "string" && t.toLowerCase() === "jobposting") ||
              (Array.isArray(t) && t.some((x) => typeof x === "string" && x.toLowerCase() === "jobposting"));
            if (isJob) {
              const title = (obj.title || obj.name || "").trim();
              let company = "";
              const org = obj.hiringOrganization || obj.hiringorganization;
              if (org) {
                if (typeof org === "string") company = org.trim();
                else if (org.name) company = String(org.name).trim();
              }
              if (title || company) {
                candidates.push({ company, role: title });
              }
            }
            for (const k in obj) {
              if (Object.prototype.hasOwnProperty.call(obj, k)) {
                walk(obj[k]);
              }
            }
          }
  
          walk(json);
          if (candidates.length) {
            console.log("Job Tracker: Indeed structured-data extract", candidates[0]);
            return candidates[0];
          }
        }
        return null;
      } catch (e) {
        console.error("Job Tracker: Indeed structured-data error", e);
        return null;
      }
    }
  
    // 5.2 Fallback: right-pane extractor (detail panel only)
    function extractIndeedRightPane() {
        const host = location.hostname.toLowerCase();
        if (!host.includes("indeed")) return null;
      
        const vw = window.innerWidth || 1200;
        const rightStart = vw * 0.4;
        const overlay = document.getElementById("jt-overlay-container");
      
        // Try to detect the search query so we can ignore headings like "developer jobs".
        let searchText = "";
        try {
          const qInput =
            document.querySelector('input[name="q"]') ||
            document.querySelector("#text-input-what") ||
            document.querySelector('input[aria-label*="what"], input[aria-label*="What"]');
          if (qInput && qInput.value) {
            searchText = String(qInput.value).trim().toLowerCase();
          }
        } catch (e) {
          // ignore
        }
      
        const blacklistTitles = new Set([
          "profile",
          "profile insights",
          "recommended jobs",
          "similar jobs",
          "developer jobs",
        ]);
        if (searchText) {
          blacklistTitles.add(searchText);
          blacklistTitles.add(searchText + " jobs");
        }
      
        // Collect heading candidates in the right pane.
        const headings = Array.from(document.querySelectorAll("h1, h2"));
        const candidates = [];
        for (const h of headings) {
          if (!(h instanceof Element)) continue;
          if (overlay && overlay.contains(h)) continue;
      
          const text = (h.innerText || "").trim();
          if (!text || text.length > 160) continue;
      
          const lower = text.toLowerCase();
          if (blacklistTitles.has(lower)) continue;
      
          const rect = h.getBoundingClientRect();
          if (rect.left < rightStart) continue;
          if (rect.width < 150) continue;
      
          candidates.push({ el: h, rect, text });
        }
      
        if (!candidates.length) {
          console.log("Job Tracker: Indeed right-pane – no heading found");
          return null;
        }
      
        // Top-most heading on the right side is usually the job title.
        candidates.sort((a, b) => a.rect.top - b.rect.top);
        const titleEl = candidates[0].el;
        const role = candidates[0].text;
        const titleRect = candidates[0].rect;
      
        // Find a container that clearly belongs to the right panel.
        let container = titleEl.closest("section, article, div") || titleEl;
        let depth = 0;
        while (container && container !== document.body && depth < 6) {
          const r = container.getBoundingClientRect();
          if (r.left >= rightStart && r.width > vw * 0.3) break;
          container = container.parentElement;
          depth++;
        }
        if (!container) container = titleEl;
      
        // Now, look for the company name near the title, below it.
        let company = "";
        const overlayNode = overlay;
        const nodes = container.querySelectorAll("a, span, div, strong");
        for (const el of nodes) {
          if (!(el instanceof Element)) continue;
          if (overlayNode && overlayNode.contains(el)) continue;
          const rect = el.getBoundingClientRect();
          if (rect.left < rightStart) continue;
          if (rect.top < titleRect.top - 4) continue;
          if (rect.top > titleRect.top + 140) continue;
      
          const txt = (el.innerText || "").trim();
          if (!txt || txt.length > 80) continue;
          const lower = txt.toLowerCase();
          if (
            lower.startsWith("$") ||
            /\d/.test(txt) ||
            [
              "full-time",
              "part-time",
              "contract",
              "hybrid work",
              "qualifications",
              "job details",
              "about the company",
              "company info",
              "profile",
              "profile insights",
              "developer jobs",
            ].includes(lower)
          ) {
            continue;
          }
          company = txt;
          break;
        }
      
        if (!company && !role) return null;
        console.log("Job Tracker: Indeed right-pane extract", { company, role });
        return { company, role };
      }
      
  
    // 5.3 Single function used for Indeed jobs
// 5.3 Single function used for Indeed jobs
// 5.3 Single function used for Indeed jobs (simplified & more robust)
// 5.3 Single function used for Indeed jobs (final tuned version)
function extractIndeedJob() {
    if (!location.hostname.toLowerCase().includes("indeed")) return null;
  
    const text = (el) =>
      el && el.textContent
        ? el.textContent.replace(/\s+/g, " ").trim()
        : "";
  
    // Right-hand job detail pane for the layouts you've shown
    const root =
      document.querySelector("[data-testid='jobsearch-RightPane']") ||
      document.querySelector("#jobsearch-JobComponent-embeddedBody") ||
      document.querySelector(".jobsearch-RightPane") ||
      document;
  
    // ---------- ROLE / POSITION ----------
  
    const titleSelectors = [
      "h1[data-testid='jobTitle']",
      "[data-testid='jobsearch-JobInfoHeader-title']",
      "h2[data-testid='jobTitle']",                 // some layouts use h2
      "h1.jobsearch-JobInfoHeader-title",
      ".jobsearch-JobInfoHeader-title",
      ".jobsearch-JobInfoHeader-title-container h1",
      "h1",
      "h2"
    ];
  
    let titleEl = null;
    let role = "";
  
    for (const sel of titleSelectors) {
      const el = root.querySelector(sel);
      const t = text(el);
      if (el && t && t.length <= 160) {
        titleEl = el;
        role = t;
        break;
      }
    }
  
    if (role) {
      const badTitles = ["job details", "developer jobs"];
      if (badTitles.includes(role.toLowerCase())) {
        role = "";
      }
    }
  
    // ---------- COMPANY / ORGANIZATION ----------
  
    let company = "";
  
    // Primary: explicit company containers
    const companyContainer =
      root.querySelector("[data-testid='inlineHeader-companyName']") ||
      root.querySelector("[data-testid='companyName']") ||
      root.querySelector(".jobsearch-CompanyInfoWithoutHeaderImage") ||
      root.querySelector(".jobsearch-CompanyInfoWithoutHeaderImage div");
  
    if (companyContainer) {
      const el = companyContainer.querySelector("a") || companyContainer;
      const t = text(el);
      if (t && t.length <= 120) {
        company = t;
      }
    }
  
    // Fallback: look for a clean text node right below the title
    if (!company && titleEl) {
      const titleRect = titleEl.getBoundingClientRect();
      const candidates = Array.from(
        root.querySelectorAll("a, span, div, strong")
      ).filter((el) => {
        if (!(el instanceof Element)) return false;
        const t = text(el);
        if (!t || t.length > 120 || t.length < 2) return false;
  
        const lower = t.toLowerCase();
        // Skip things that clearly aren't company names
        if (role && lower === role.toLowerCase()) return false;
        if (t.includes("$") || /\d/.test(t)) return false;
        if (
          /\b(full-time|part-time|contract|remote|hybrid work|job type|job details|profile insights|recommended jobs|similar jobs)\b/i.test(
            t
          )
        ) {
          return false;
        }
  
        const r = el.getBoundingClientRect();
        // Must be in (roughly) the same block under the title
        if (r.top < titleRect.top - 2) return false;
        if (r.top > titleRect.bottom + 150) return false;
  
        return true;
      });
  
      // Closest to the title wins
      candidates.sort((a, b) => {
        const da = Math.abs(a.getBoundingClientRect().top - titleRect.bottom);
        const db = Math.abs(b.getBoundingClientRect().top - titleRect.bottom);
        return da - db;
      });
  
      if (candidates[0]) {
        company = text(candidates[0]);
      }
    }
  
    if (!company && !role) return null;
  
    console.log("Job Tracker: Indeed extract (tuned)", { company, role });
    return { company, role };
  }
  
  
  
    // ---------- 6) LinkedIn extractor (UNCHANGED) ----------
  
// ---------- 6) Site-specific extractors (updated) ----------

function extractLinkedInJob() {
    if (!location.hostname.toLowerCase().includes("linkedin")) return null;
  
    const overlay = document.getElementById("jt-overlay-container");
    const main = document.querySelector("main") || document.body;
  
    const safeText = (el) =>
      el && el.textContent ? el.textContent.trim() : "";
  
    // ---- Role / Position ----
    let titleEl = null;
    let role = "";
  
    const titleSelectors = [
      // New unified jobs layout
      "h1[class*='jobs-unified-top-card__job-title']",
      ".jobs-unified-top-card__content--two-pane h1",
      ".jobs-unified-top-card__content--two-pane h2",
      // Older layouts
      "section h1",
      "main h1"
    ];
  
    for (const sel of titleSelectors) {
      const el = main.querySelector(sel);
      if (el && (!overlay || !overlay.contains(el))) {
        const txt = safeText(el);
        if (txt && txt.length <= 160) {
          titleEl = el;
          role = txt;
          break;
        }
      }
    }
  
    if (!role) {
      const h1 = Array.from(main.querySelectorAll("h1")).find((h) => {
        if (!(h instanceof Element)) return false;
        if (overlay && overlay.contains(h)) return false;
        const t = safeText(h);
        return t && t.length <= 160;
      });
      if (h1) {
        titleEl = h1;
        role = safeText(h1);
      }
    }
  
    // ---- Company / Organization ----
    let company = "";
  
    const companySelectors = [
      // Current job details top card
      ".job-details-jobs-unified-top-card__company-name a",
      ".job-details-jobs-unified-top-card__company-name",
      // Older unified layouts
      ".jobs-unified-top-card__company-name a",
      ".jobs-unified-top-card__company-name",
      // Very old layout
      ".topcard__org-name-link",
      "[data-test-id='job-details-company']"
    ];
  
    for (const sel of companySelectors) {
      const el = main.querySelector(sel);
      const txt = safeText(el);
      if (txt && txt.length <= 120) {
        company = txt;
        break;
      }
    }
  
    // Fallback: look around the title for /company/ links etc.
    if (!company && titleEl) {
      let node = titleEl.parentElement;
      let depth = 0;
  
      while (node && node !== document.body && depth < 5 && !company) {
        const anchors = node.querySelectorAll("a");
        for (const a of anchors) {
          const href = (a.getAttribute("href") || "").toLowerCase();
          const txt = safeText(a);
          if (!txt || txt.length > 120) continue;
  
          if (
            href.includes("/company/") ||
            href.includes("/school/") ||
            href.includes("/org/") ||
            a.hasAttribute("data-control-id")
          ) {
            company = txt;
            break;
          }
        }
        node = node.parentElement;
        depth++;
      }
    }
  
    // If we still have no company but we do have a role,
    // return the role and let generic fallback NOT try to
    // guess random text as company.
    if (!company && !role) return null;
  
    console.log("Job Tracker: LinkedIn extract", { company, role });
    return { company, role };
  }
  
  
    // ---------- 7) Generic fallback (small) ----------
  
    function genericExtractJob() {
      const overlay = document.getElementById("jt-overlay-container");
      const h1 = Array.from(document.querySelectorAll("h1")).find((h) => {
        if (!(h instanceof Element)) return false;
        if (overlay && overlay.contains(h)) return false;
        const t = (h.innerText || "").trim();
        return t && t.length <= 160;
      });
      const role = h1 ? (h1.innerText || "").trim() : "";
  
      let company = "";
      if (h1) {
        const container = h1.closest("article, section, div") || h1;
        const sels = [
          "[data-testid*='company']",
          "[data-automation-id*='company']",
          "[class*='companyName']",
          ".company",
          ".employer"
        ];
        for (const sel of sels) {
          const el = container.querySelector(sel);
          if (el && el.textContent && el.textContent.trim()) {
            company = el.textContent.trim();
            break;
          }
        }
      }
  
      console.log("Job Tracker: generic extract", { company, role });
      return { company, role };
    }
  
    // ---------- 8) Unified extractor ----------
    // Final cleanup / sanity check for extracted job data
    function sanitizeJobData(raw, host) {
        if (!raw) return raw || { company: "", role: "" };
  
        let company = (raw.company || "").trim();
        let role = (raw.role || "").trim();
  
        const lowerHost = (host || "").toLowerCase();
  
        function isBadCommon(text) {
          if (!text) return true;
          const t = text.trim();
          const lower = t.toLowerCase();
  
          // Too long, probably a paragraph
          if (t.length > 160) return true;
  
          // Obviously not a title / company
          const badExact = [
            "job details",
            "profile insights",
            "profile",
            "about the company",
            "company overview",
            "similar jobs",
            "recommended jobs",
            "your profile",
            "resume",
            "more jobs like this",
            "here's how the job details align with your profile.",
            "here's how the job details align with your profile",
          ];
          if (badExact.includes(lower)) return true;
  
          const badSubstrings = [
            "here's how the job",
            "align with your profile",
            "do you have experience",
            "get more insights",
            "skills required",
            "qualifications",
            "estimated commute",
            "add your address",
            "shift and schedule",
            "benefits",
            "pay",
            "salary",
          ];
          for (const s of badSubstrings) {
            if (lower.includes(s)) return true;
          }
  
          return false;
        }
  
        function isBadForCompany(text) {
          if (!text) return true;
          const t = text.trim();
          const lower = t.toLowerCase();
  
          if (isBadCommon(t)) return true;
  
          // Company should not look like money or a sentence with numbers
          if (t.includes("$") || /[\d]/.test(t)) return true;
  
          const badCompanySub = [
            "full-time",
            "part-time",
            "contract",
            "temporary",
            "internship",
            "commission",
            "remote",
            "hybrid work",
            "job type",
            "job details",
            "profile insights",
          ];
          for (const s of badCompanySub) {
            if (lower.includes(s)) return true;
          }
  
          // If it ends with a period, it's likely a sentence, not a company name.
          if (t.endsWith(".")) return true;
  
          return false;
        }
  
        function isBadForRole(text) {
          if (!text) return true;
          const t = text.trim();
          const lower = t.toLowerCase();
  
          if (isBadCommon(t)) return true;
  
          const badRoleExact = [
            "job details",
            "profile insights",
            "similar jobs",
            "recommended jobs",
          ];
          if (badRoleExact.includes(lower)) return true;
  
          // Titles very rarely contain a question mark
          if (t.includes("?")) return true;
  
          return false;
        }
  
        // Clean company / role independently
        if (company && isBadForCompany(company)) {
          company = "";
        }
        if (role && isBadForRole(role)) {
          role = "";
        }
  
        // If company and role collapse to the same thing, prefer role and blank company
        if (
          company &&
          role &&
          company.toLowerCase() === role.toLowerCase()
        ) {
          company = "";
        }
  
        // On Indeed, be a bit stricter: if company still looks like garbage, drop it.
        if (lowerHost.includes("indeed")) {
          if (company && isBadForCompany(company)) {
            company = "";
          }
          if (role && isBadForRole(role)) {
            role = "";
          }
        }
  
        return {
          company: company || "",
          role: role || "",
        };
      }
    
      function extractJobDataFromPage() {
        const host = location.hostname.toLowerCase();
        let raw = null;
  
        if (host.includes("indeed")) {
          const ind = extractIndeedJob();
          if (ind && (ind.company || ind.role)) {
            raw = ind;
          } else {
            raw = genericExtractJob();
          }
        } else if (host.includes("linkedin")) {
          const li = extractLinkedInJob();
          if (li && (li.company || li.role)) {
            raw = li;
          } else {
            raw = genericExtractJob();
          }
        } else {
          raw = genericExtractJob();
        }
  
        return sanitizeJobData(raw, host);
      }
  
  
    // ---------- 9) Backend helpers (unchanged) ----------
  
    function getJwtToken() {
      return new Promise((resolve) => {
        try {
          if (!chrome?.storage?.local) return resolve(null);
          chrome.storage.local.get(["jtToken"], (res) =>
            resolve(res?.jtToken || null)
          );
        } catch (e) {
          console.error("Job Tracker: error reading token", e);
          resolve(null);
        }
      });
    }
  
    function ensureTokenOrWarn(token) {
      if (token) return true;
      if (!loginWarningShown) {
        loginWarningShown = true;
        alert("Open the Job Tracker web app, sign in once, then reload this job page.");
      }
      return false;
    }
  
    async function sendApplicationToBackend({ company, role, notes, url, resumeFile }) {
      const token = await getJwtToken();
      if (!ensureTokenOrWarn(token)) throw new Error("No JWT token");
  
      const form = new FormData();
      form.append("company", company || "");
      form.append("position", role || "");
      form.append("status", "SAVED");
      form.append("jobLink", url || "");
      form.append("notes", notes || "");
      form.append("nextActionDate", "");
      if (resumeFile) form.append("resume", resumeFile);
  
      const resp = await fetch(`${JOB_TRACKER_API_BASE}/api/apps`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form
      });
  
      if (!resp.ok) throw new Error(`Backend error: ${resp.status}`);
    }
  
    async function sendWishlistToBackend({ company, role, url, notes }) {
      const token = await getJwtToken();
      if (!ensureTokenOrWarn(token)) throw new Error("No JWT token");
  
      const resp = await fetch(`${JOB_TRACKER_API_BASE}/api/wishlist`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          company: company || "",
          position: role || "",
          url: url || "",
          notes: notes || ""
        })
      });
  
      if (!resp.ok) throw new Error(`Backend error: ${resp.status}`);
    }
  
    // ---------- 10) Overlay UI (same as before) ----------
  
    function createOverlay() {
      if (overlaySuppressed) return;
      if (document.getElementById("jt-overlay-container")) return;
      if (!looksLikeJobPage()) return;
  
      const container = document.createElement("div");
      container.id = "jt-overlay-container";
  
      const overlay = document.createElement("div");
      overlay.id = "jt-overlay";
      overlay.innerHTML = `
        <div id="jt-header-row">
          <h2>Save this job to Job Tracker?</h2>
          <div id="jt-header-controls">
            <button id="jt-wishlist-btn" type="button" title="Add to wishlist">♡</button>
            <button id="jt-minimize" type="button" title="Collapse">–</button>
          </div>
        </div>
        <div id="jt-status-row" aria-live="polite"></div>
        <div id="jt-form-section">
          <div class="jt-field-group">
            <label for="jt-company">Organization</label>
            <input type="text" id="jt-company" />
          </div>
          <div class="jt-field-group">
            <label for="jt-role">Role / Position</label>
            <input type="text" id="jt-role" />
          </div>
          <div class="jt-field-group">
            <label for="jt-notes">Notes</label>
            <textarea id="jt-notes" placeholder="Quick notes about this job..."></textarea>
          </div>
          <div class="jt-field-group">
            <label for="jt-resume">Resume</label>
            <input type="file" id="jt-resume" accept=".pdf,.doc,.docx" />
          </div>
        </div>
        <div id="jt-overlay-actions">
          <button id="jt-cancel" type="button">Close</button>
          <button id="jt-save" type="button">Save</button>
        </div>
      `;
  
      const bubble = document.createElement("button");
      bubble.id = "jt-overlay-bubble";
      bubble.type = "button";
      bubble.title = "Open Job Tracker";
  
      const img = document.createElement("img");
      try {
        if (chrome?.runtime?.getURL) img.src = chrome.runtime.getURL("logo32.png");
      } catch {}
      img.alt = "Job Tracker";
      img.onerror = () => {
        img.remove();
        bubble.textContent = "JT";
      };
      if (img.src) bubble.appendChild(img);
      else bubble.textContent = "JT";
  
      container.appendChild(overlay);
      container.appendChild(bubble);
      document.body.appendChild(container);
  
      initOverlayEvents(container);
      refreshOverlayFromPage();
    }
  
    function refreshOverlayFromPage() {
      const container = document.getElementById("jt-overlay-container");
      if (!container || !looksLikeJobPage()) return;
  
      const companyInput = document.getElementById("jt-company");
      const roleInput = document.getElementById("jt-role");
      if (!companyInput || !roleInput) return;
  
      const job = extractJobDataFromPage();
      if (!job) return;
  
      const company = (job.company || "").trim();
      const role = (job.role || "").trim();
      if (!company && !role) return;
  
      const changed =
    company !== lastJobData.company || role !== lastJobData.role;
  if (!changed) return;

  lastJobData = { company, role };

  // Always overwrite so stale values don’t hang around
  companyInput.value = company;
  roleInput.value = role;

  console.log("Job Tracker: overlay updated", lastJobData);
}

  
    function initOverlayEvents(container) {
      const overlay = container.querySelector("#jt-overlay");
      const bubble = container.querySelector("#jt-overlay-bubble");
      const minimizeBtn = container.querySelector("#jt-minimize");
      const cancelBtn = container.querySelector("#jt-cancel");
      const saveBtn = container.querySelector("#jt-save");
      const wishlistBtn = container.querySelector("#jt-wishlist-btn");
      const statusRow = container.querySelector("#jt-status-row");
  
      let collapsed = false;
      const setCollapsed = (state) => {
        collapsed = state;
        overlay.style.display = collapsed ? "none" : "block";
        bubble.style.display = "flex";
        if (collapsed) container.setAttribute("data-jt-suppressed", "true");
        else container.removeAttribute("data-jt-suppressed");
      };
  
      minimizeBtn.onclick = () => setCollapsed(true);
      bubble.onclick = () => setCollapsed(false);
  
      cancelBtn.onclick = () => {
        overlaySuppressed = true;
        container.remove();
      };
  
      saveBtn.onclick = async () => {
        const companyEl = document.getElementById("jt-company");
        const roleEl = document.getElementById("jt-role");
        const notesEl = document.getElementById("jt-notes");
        const resumeEl = document.getElementById("jt-resume");
  
        const company = (companyEl.value || "").trim();
        const role = (roleEl.value || "").trim();
        const notes = (notesEl && notesEl.value) || "";
        const resumeFile = resumeEl.files && resumeEl.files[0] ? resumeEl.files[0] : null;
  
        if (!company || !role) {
          alert("Please fill in both Organization and Role.");
          return;
        }
        if (!resumeFile) {
          alert("Please upload a resume before saving.");
          return;
        }
  
        try {
          await sendApplicationToBackend({
            company,
            role,
            notes,
            url: getCurrentUrl(),
            resumeFile
          });
          if (statusRow) statusRow.textContent = "Saved to your Job Tracker.";
          alert("Saved to your Job Tracker!");
          container.remove();
        } catch (e) {
          console.error("Job Tracker: error saving job", e);
          alert("Failed to save. Check console.");
        }
      };
  
      wishlistBtn.onclick = async () => {
        const companyEl = document.getElementById("jt-company");
        const roleEl = document.getElementById("jt-role");
        const notesEl = document.getElementById("jt-notes");
  
        const company = (companyEl.value || "").trim();
        const role = (roleEl.value || "").trim();
        const notes = (notesEl && notesEl.value) || "";
  
        if (!company || !role) {
          alert("Please fill in Organization and Role before adding to wishlist.");
          return;
        }
  
        wishlistBtn.classList.add("jt-heart--active");
        wishlistBtn.textContent = "♥";
        if (statusRow) statusRow.textContent = "Added to wishlist.";
  
        try {
          await sendWishlistToBackend({
            company,
            role,
            url: getCurrentUrl(),
            notes
          });
        } catch (e) {
          console.error("Job Tracker: error adding to wishlist", e);
          if (statusRow) statusRow.textContent = "Failed to add to wishlist.";
          wishlistBtn.classList.remove("jt-heart--active");
          wishlistBtn.textContent = "♡";
          alert("Failed to add to wishlist. Check console.");
        }
      };
    }
  
    // ---------- 11) Observer & init ----------
  
    function scheduleRefresh() {
      if (mutationDebounce) clearTimeout(mutationDebounce);
      mutationDebounce = setTimeout(() => {
        const hasOverlay = !!document.getElementById("jt-overlay-container");
        const isJob = looksLikeJobPage();
        if (isJob && !hasOverlay && !overlaySuppressed) createOverlay();
        else if (isJob && hasOverlay) refreshOverlayFromPage();
        else if (!isJob && hasOverlay) {
          document.getElementById("jt-overlay-container")?.remove();
        }
      }, 250);
    }
  
    function startObserver() {
      if (observerStarted) return;
      observerStarted = true;
      if (!document.body) return;
  
      const mo = new MutationObserver(scheduleRefresh);
      mo.observe(document.body, { childList: true, subtree: true });
  
      document.addEventListener("click", scheduleRefresh, true);
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) scheduleRefresh();
      });
    }
  
    function initJobTracker() {
      injectStyles();
      setTimeout(() => {
        if (looksLikeJobPage() && !document.getElementById("jt-overlay-container")) {
          createOverlay();
        }
        startObserver();
      }, 800);
    }
  
    if (document.readyState === "complete" || document.readyState === "interactive") {
      initJobTracker();
    } else {
      document.addEventListener("DOMContentLoaded", initJobTracker);
    }
  })();
  