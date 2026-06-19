/**
 * Shared navigation and transition controller.
 *
 * This file is loaded by every public page. It keeps the top navigation state in
 * sync, handles the glass-tab page transitions, preloads the donation page, and
 * preserves normal browser behaviour for modifier clicks and reduced-motion users.
 */
const topbar = document.querySelector(".topbar");
const actionMenus = document.querySelectorAll(".action-menu");
const modeTabs = document.querySelector(".mode-tabs");
const modeLinks = [...document.querySelectorAll(".mode-tab")];
let pageLoaderElement; // lazily-created loading overlay, built on first use
let donationScrollFadeTimer; // debounce timer for the donation-bubble scroll fade
let hasPreloadedDonationPage = false; // guard so we only preload donate.html once
const modeTransitionMs = 320; // how long the glass-tab loader shows before navigating
const donationTransitionMs = 780; // longer, since the donation transition has its own flourish

/**
 * Work out which "mode" a URL belongs to from its filename. Used both for the current
 * page and for link targets, so we can tell when a click actually changes mode.
 * @param {string} url - absolute or relative URL (defaults to the current page)
 * @returns {"study"|"map"|"donate"|"discover"} the page mode
 */
function pageModeFromUrl(url = window.location.href) {
  const { pathname } = new URL(url, window.location.href);
  const page = pathname.split("/").pop() || "index.html"; // last path segment, defaulting to the home page
  if (page === "list.html") {
    return "study";
  }
  if (page === "graph.html") {
    return "map";
  }
  if (page === "donate.html") {
    return "donate";
  }
  return "discover";
}

const currentMode = pageModeFromUrl(); // the mode of the page we're on right now

/**
 * Find the index of the tab marked as the current page, used to park the sliding
 * highlight when nothing is hovered/focused. Falls back to 0 if none is marked.
 * @returns {number} index into modeLinks
 */
function currentModeIndex() {
  return Math.max(
    0,
    modeLinks.findIndex((link) => link.getAttribute("aria-current") === "page" || link.classList.contains("is-current"))
  );
}

/**
 * Move the glass highlight to a given tab by setting a CSS custom property the
 * stylesheet reads to position the slider. Pure presentation, no navigation.
 * @param {number} index - which tab the highlight should sit under
 */
function setModeFocus(index) {
  modeTabs?.style.setProperty("--active-index", String(Math.max(0, index)));
}

/**
 * Return the shared loading overlay, building it on first call and caching it.
 * It's a polite live-region so screen readers announce the "Loading" state.
 * @returns {HTMLElement} the loader element (appended to <body>)
 */
function ensurePageLoader() {
  if (pageLoaderElement) {
    return pageLoaderElement;
  }

  pageLoaderElement = document.createElement("div");
  pageLoaderElement.className = "page-loader";
  pageLoaderElement.setAttribute("role", "status");
  pageLoaderElement.setAttribute("aria-live", "polite");
  pageLoaderElement.innerHTML = `
    <div class="loader-island">
      <span class="loader-mark" aria-hidden="true">粵</span>
      <span class="loader-copy"><strong>CantoHub</strong><small>Loading</small></span>
      <span class="loader-dots" aria-hidden="true"><i></i><i></i><i></i></span>
    </div>
  `;
  document.body.append(pageLoaderElement);
  return pageLoaderElement;
}

/**
 * Show the loading overlay with a context label (e.g. "Opening Study").
 * @param {string} label - the small caption shown under the CantoHub mark
 */
function showPageLoader(label = "Loading") {
  const loader = ensurePageLoader();
  const labelNode = loader.querySelector(".loader-copy small");
  if (labelNode) {
    labelNode.textContent = label;
  }
  loader.classList.add("is-visible");
}

/** Hide the loading overlay (no-op if it was never created). */
function hidePageLoader() {
  pageLoaderElement?.classList.remove("is-visible");
}

/**
 * Add a <link rel="prefetch"/"preload"> hint to <head>, skipping it if an identical
 * one already exists so we don't stack duplicates on repeated hovers.
 * @param {string} rel - "prefetch" or "preload"
 * @param {string} href - resource URL
 * @param {string} [as] - the `as` attribute for preload (e.g. "style", "audio")
 */
function appendPreloadHint(rel, href, as) {
  if (document.head.querySelector(`link[rel="${rel}"][href="${href}"]`)) {
    return;
  }

  const link = document.createElement("link");
  link.rel = rel;
  link.href = href;
  if (as) {
    link.as = as;
  }
  document.head.append(link);
}

/**
 * Warm up the donation page so it opens instantly when clicked. Triggered on first
 * hover/focus/touch of a donation bubble. Prefetches the HTML, preloads the shared
 * stylesheet and the donation music, and force-caches the page with a real fetch.
 * Guarded so all that work only happens once per page load.
 */
function preloadDonationPage() {
  if (hasPreloadedDonationPage) {
    return;
  }

  hasPreloadedDonationPage = true;
  appendPreloadHint("prefetch", "donate.html");
  appendPreloadHint("preload", "styles.css", "style");
  appendPreloadHint("preload", "assets/donation-music.mp3", "audio");
  // Best-effort warm-up; swallow errors since this is purely an optimisation.
  window.fetch?.("donate.html", { cache: "force-cache" }).catch(() => {});
}

/**
 * Short synthesized flourish used before opening the donation page. It avoids a
 * network sound dependency while still making the transition feel deliberate.
 * Built live with the Web Audio API: a rising three-note arpeggio over a master gain
 * envelope, plus a filtered noise "whoosh". Silently no-ops if Web Audio is unavailable.
 */
function playDonationTransitionSfx() {
  const AudioContext = window.AudioContext || window.webkitAudioContext; // Safari prefixes it
  if (!AudioContext) {
    return;
  }

  const context = new AudioContext();
  const now = context.currentTime;
  // Master envelope: quick fade in, then a long fade out so the whole thing breathes.
  // (exponential ramps can't hit 0, hence the tiny 0.0001 floor values.)
  const master = context.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.32, now + 0.04);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
  master.connect(context.destination);

  // Three sine tones (G4, D5, G5) staggered into a quick rising arpeggio, each pitch-
  // bending upward as it plays for a bright "lift" feel.
  [
    { frequency: 392, delay: 0 },
    { frequency: 587.33, delay: 0.055 },
    { frequency: 783.99, delay: 0.11 }
  ].forEach(({ frequency, delay }) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, now + delay);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * 1.42, now + delay + 0.42);
    gain.gain.setValueAtTime(0.0001, now + delay);
    gain.gain.exponentialRampToValueAtTime(0.22, now + delay + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.5);
    oscillator.connect(gain);
    gain.connect(master);
    oscillator.start(now + delay);
    oscillator.stop(now + delay + 0.54);
  });

  // A ~0.48s burst of white noise that fades out across the buffer, then gets band-pass
  // filtered and swept upward to read as a soft "whoosh" under the arpeggio.
  const noiseLength = Math.floor(context.sampleRate * 0.48);
  const noiseBuffer = context.createBuffer(1, noiseLength, context.sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  for (let index = 0; index < noiseLength; index += 1) {
    // random sample in [-1, 1], scaled down linearly so it tapers to silence at the end
    noiseData[index] = (Math.random() * 2 - 1) * (1 - index / noiseLength);
  }
  const noise = context.createBufferSource();
  const noiseFilter = context.createBiquadFilter();
  const noiseGain = context.createGain();
  noise.buffer = noiseBuffer;
  noiseFilter.type = "bandpass";
  noiseFilter.frequency.setValueAtTime(900, now);
  noiseFilter.frequency.exponentialRampToValueAtTime(3600, now + 0.42);
  noiseGain.gain.setValueAtTime(0.0001, now);
  noiseGain.gain.exponentialRampToValueAtTime(0.16, now + 0.05);
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
  noise.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(master);
  noise.start(now);
  noise.stop(now + 0.5);

  window.setTimeout(() => context.close(), 900); // free the audio context once it's done
}

/**
 * Intercept a click on a donation bubble to play the flourish + overlay, then navigate
 * after the animation. Bails out (letting the browser navigate normally) on modifier or
 * non-left clicks — so cmd/ctrl/middle-click still opens a new tab — and for reduced-motion users.
 * @param {HTMLAnchorElement} link - the donation link clicked
 * @param {MouseEvent} event - the click event
 */
function runDonationTransition(link, event) {
  // Modifier/non-primary clicks and reduced-motion users get plain navigation, no effects.
  if (
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey ||
    event.button !== 0 ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }

  event.preventDefault(); // we'll navigate ourselves after the transition
  preloadDonationPage();
  playDonationTransitionSfx();
  // Flag for the donation page so it knows it was reached via this animated transition.
  sessionStorage.setItem("cantohub:donation-arriving", "true");
  // Anchor the overlay's burst to the centre of the link that was clicked, so the
  // animation appears to radiate out from the button itself (passed to CSS as vars).
  const rect = link.getBoundingClientRect();
  const originX = rect.left + rect.width / 2;
  const originY = rect.top + rect.height / 2;
  const overlay = document.createElement("div");
  overlay.className = "donation-transition";
  overlay.style.setProperty("--donation-origin-x", `${originX}px`);
  overlay.style.setProperty("--donation-origin-y", `${originY}px`);
  overlay.innerHTML = `
    <div class="donation-transition-burst" aria-hidden="true"></div>
    <div class="donation-transition-mark" aria-hidden="true">支</div>
    <p>Opening donation page</p>
  `;
  document.body.append(overlay);
  document.body.classList.add("is-opening-donation");

  // Let the overlay animation play out, then actually go to the donation page.
  window.setTimeout(() => {
    window.location.href = link.href;
  }, donationTransitionMs);
}

/**
 * Runs once on every page load to finish the "arrival" half of a page transition.
 * Records the mode we arrived in, and when we've just landed on Discover *from* a
 * different page, plays a staged entrance for the topbar (held one frame, then
 * animated in) to avoid the flicker the older approach had.
 */
function runArrivalTransition() {
  // The Discover tab expands the extra library actions only after the browser has
  // painted once; this prevents the older flicker that happened during navigation.
  const previousMode = sessionStorage.getItem("cantohub:last-mode");
  sessionStorage.setItem("cantohub:last-mode", currentMode);

  if (currentMode === "discover" && previousMode && previousMode !== "discover") {
    // Hold the topbar in its pre-entrance state for one painted frame...
    topbar?.classList.add("is-arrival-held");
    // ...then on the next frame release the "pending" lock and kick off the entrance.
    // Double rAF guarantees the browser has painted the held state first, so the
    // transition actually animates instead of being skipped.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.documentElement.classList.remove("pending-discover-arrival");
        topbar?.classList.remove("is-arrival-held");
        topbar?.classList.add("is-entering-discover");
      });
    });
    // Clean up the entrance class once the animation has finished.
    window.setTimeout(() => {
      topbar?.classList.remove("is-entering-discover");
    }, 620);
  } else {
    // Not an animated Discover arrival — just drop the pending lock so the page shows.
    document.documentElement.classList.remove("pending-discover-arrival");
  }
}

/** Add a "scrolled" class once the user nudges past 12px, so the topbar can go solid. */
function updateTopbarState() {
  topbar?.classList.toggle("is-scrolled", window.scrollY > 12);
}

/**
 * While scrolling on a page that has a donation bubble, briefly mark the body as
 * "scrolling" so the bubble can fade/shrink out of the way, then restore it ~220ms
 * after scrolling stops. The debounce timer resets on every scroll event.
 */
function updateDonationScrollState() {
  if (!document.querySelector(".donation-bubble")) {
    return; // no bubble on this page, nothing to do
  }

  document.body.classList.add("is-donation-scrolling");
  window.clearTimeout(donationScrollFadeTimer);
  donationScrollFadeTimer = window.setTimeout(() => {
    document.body.classList.remove("is-donation-scrolling");
  }, 220);
}

/**
 * Close every open <details> action menu, optionally leaving one open. Used so only a
 * single overflow menu can be open at a time, and to dismiss them on outside-click/Escape.
 * @param {HTMLElement|null} exceptMenu - a menu to leave open (the one just opened)
 */
function closeActionMenus(exceptMenu = null) {
  actionMenus.forEach((menu) => {
    if (menu !== exceptMenu) {
      menu.open = false;
    }
  });
  updateActionOpenState();
}

/** Reflect on the topbar whether any action menu is currently open (for styling). */
function updateActionOpenState() {
  topbar?.classList.toggle("has-open-actions", [...actionMenus].some((menu) => menu.open));
}

// --- Initial setup on load: sync topbar, park the tab highlight, finish any arrival
//     animation, and wire up scroll/load listeners. ---
updateTopbarState();
setModeFocus(currentModeIndex());
runArrivalTransition();
window.addEventListener("scroll", updateTopbarState, { passive: true });
window.addEventListener("scroll", updateDonationScrollState, { passive: true });
window.addEventListener("load", () => {
  // Small delay so the loader doesn't flash off before the new page has settled.
  window.setTimeout(hidePageLoader, 180);
});

// Mode tabs (Discover / Study / Map / Donate): drive the highlight on hover/focus and
// run the glass-tab loader transition on click when we're genuinely changing page.
modeLinks.forEach((link, index) => {
  link.addEventListener("mouseenter", () => setModeFocus(index));
  link.addEventListener("focus", () => setModeFocus(index));
  link.addEventListener("click", (event) => {
    setModeFocus(index);
    topbar?.classList.add("is-switching");

    const targetMode = pageModeFromUrl(link.href);
    // Only animate a real cross-page move with a plain left click — modifier/middle
    // clicks must keep their native new-tab behaviour, and same-mode clicks are no-ops.
    const shouldAnimatePageSwitch =
      targetMode !== currentMode &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.button === 0;

    // Modifier click / same mode: let the browser do its thing, just record where we came from.
    if (!shouldAnimatePageSwitch) {
      sessionStorage.setItem("cantohub:last-mode", currentMode);
      return;
    }

    sessionStorage.setItem("cantohub:last-mode", currentMode);

    // Leaving Discover gets a special "leaving" animation (the library actions collapse),
    // so we take over navigation and delay it until that animation has run.
    if (currentMode === "discover" && targetMode !== "discover") {
      event.preventDefault();
      closeActionMenus();
      showPageLoader(targetMode === "study" ? "Opening Study" : "Opening Map");
      topbar?.classList.add("is-leaving-discover");
      window.setTimeout(() => {
        window.location.href = link.href;
      }, modeTransitionMs);
      return;
    }

    // Other cross-page moves: just show the loader and let the link navigate normally.
    showPageLoader(targetMode === "discover" ? "Opening Discover" : targetMode === "study" ? "Opening Study" : "Opening Map");
  });
});

// Library sub-page links (Blocks / Stream / Saved) live in the quick-actions strip
// and the overflow menu. Give them the same cinematic loader the mode tabs use when
// moving between full pages, instead of a bare browser navigation.
const libraryLinkLabels = {
  "blocks.html": "Opening Blocks",
  "stream.html": "Opening Stream",
  "watchlist.html": "Opening Saved"
};

/** True only for a bare primary-button click — no Cmd/Ctrl/Shift/Alt. Used everywhere
 *  we need to preserve the browser's new-tab / new-window behaviour on modifier clicks. */
function isPlainLeftClick(event) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/**
 * Give the library sub-page links (Blocks / Stream / Saved) the same cinematic loader
 * the mode tabs use. Bails out for modifier clicks and reduced-motion users, and skips
 * the effect for unknown targets or a link pointing at the page we're already on.
 * @param {HTMLAnchorElement} link - the clicked library link
 * @param {MouseEvent} event - the click event
 */
function runLibraryTransition(link, event) {
  // Honour new-tab / modifier clicks and reduced-motion users: let the browser navigate normally.
  if (!isPlainLeftClick(event) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    return;
  }

  const targetPage = new URL(link.href, window.location.href).pathname.split("/").pop() || "";
  const label = libraryLinkLabels[targetPage];
  if (!label || targetPage === (window.location.pathname.split("/").pop() || "index.html")) {
    return; // Unknown target or already here — no transition needed.
  }

  event.preventDefault();
  closeActionMenus(); // tidy up any open overflow menu before we leave
  sessionStorage.setItem("cantohub:last-mode", currentMode);
  showPageLoader(label);
  topbar?.classList.add("is-switching");
  window.setTimeout(() => {
    window.location.href = link.href;
  }, modeTransitionMs);
}

// Library links live in both the quick-actions strip and the overflow menus.
document.querySelectorAll('.action-links a, .action-menu nav a').forEach((link) => {
  link.addEventListener("click", (event) => runLibraryTransition(link, event));
});

// When the pointer leaves the tab bar (or focus moves out of it), snap the highlight
// back to the current page's tab rather than leaving it stuck under a hovered one.
modeTabs?.addEventListener("mouseleave", () => setModeFocus(currentModeIndex()));
modeTabs?.addEventListener("focusout", (event) => {
  if (!modeTabs.contains(event.relatedTarget)) {
    setModeFocus(currentModeIndex());
  }
});

// Keep the overflow menus mutually exclusive: opening one closes the rest.
actionMenus.forEach((menu) => {
  menu.addEventListener("toggle", () => {
    if (menu.open) {
      closeActionMenus(menu);
    }
    updateActionOpenState();
  });
});

// Click anywhere outside an action menu closes them all.
document.addEventListener("click", (event) => {
  if (!event.target.closest(".action-menu")) {
    closeActionMenus();
  }
});

// Escape closes any open action menu — standard keyboard dismissal.
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeActionMenus();
  }
});

// Donation bubbles: warm up the donation page on first hover/focus/touch (once each),
// and hand clicks to the animated transition.
document.querySelectorAll(".donation-bubble").forEach((link) => {
  link.addEventListener("pointerenter", preloadDonationPage, { once: true });
  link.addEventListener("focus", preloadDonationPage, { once: true });
  link.addEventListener("touchstart", preloadDonationPage, { once: true, passive: true });
  link.addEventListener("click", (event) => runDonationTransition(link, event));
});
