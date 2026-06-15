const topbar = document.querySelector(".topbar");
const actionMenus = document.querySelectorAll(".action-menu");
const modeTabs = document.querySelector(".mode-tabs");
const modeLinks = [...document.querySelectorAll(".mode-tab")];
let pageLoader;
let donationScrollTimer;
let donationPreloadStarted = false;
const transitionDuration = 320;
const donationTransitionDuration = 780;

function pageModeFromUrl(url = window.location.href) {
  const { pathname } = new URL(url, window.location.href);
  const page = pathname.split("/").pop() || "index.html";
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

const currentMode = pageModeFromUrl();

function currentModeIndex() {
  return Math.max(
    0,
    modeLinks.findIndex((link) => link.getAttribute("aria-current") === "page" || link.classList.contains("is-current"))
  );
}

function setModeFocus(index) {
  modeTabs?.style.setProperty("--active-index", String(Math.max(0, index)));
}

function ensurePageLoader() {
  if (pageLoader) {
    return pageLoader;
  }

  pageLoader = document.createElement("div");
  pageLoader.className = "page-loader";
  pageLoader.setAttribute("role", "status");
  pageLoader.setAttribute("aria-live", "polite");
  pageLoader.innerHTML = `
    <div class="loader-island">
      <span class="loader-mark" aria-hidden="true">粵</span>
      <span class="loader-copy"><strong>CantoHub</strong><small>Loading</small></span>
      <span class="loader-dots" aria-hidden="true"><i></i><i></i><i></i></span>
    </div>
  `;
  document.body.append(pageLoader);
  return pageLoader;
}

function showPageLoader(label = "Loading") {
  const loader = ensurePageLoader();
  const labelNode = loader.querySelector(".loader-copy small");
  if (labelNode) {
    labelNode.textContent = label;
  }
  loader.classList.add("is-visible");
}

function hidePageLoader() {
  pageLoader?.classList.remove("is-visible");
}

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

function preloadDonationPage() {
  if (donationPreloadStarted) {
    return;
  }

  donationPreloadStarted = true;
  appendPreloadHint("prefetch", "donate.html");
  appendPreloadHint("preload", "styles.css", "style");
  appendPreloadHint("preload", "assets/donation-music.mp3", "audio");
  window.fetch?.("donate.html", { cache: "force-cache" }).catch(() => {});
}

function playDonationTransitionSfx() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) {
    return;
  }

  const context = new AudioContext();
  const now = context.currentTime;
  const master = context.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.32, now + 0.04);
  master.gain.exponentialRampToValueAtTime(0.0001, now + 0.72);
  master.connect(context.destination);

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

  const noiseLength = Math.floor(context.sampleRate * 0.48);
  const noiseBuffer = context.createBuffer(1, noiseLength, context.sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  for (let index = 0; index < noiseLength; index += 1) {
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

  window.setTimeout(() => context.close(), 900);
}

function runDonationTransition(link, event) {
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

  event.preventDefault();
  preloadDonationPage();
  playDonationTransitionSfx();
  sessionStorage.setItem("cantohub:donation-arriving", "true");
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

  window.setTimeout(() => {
    window.location.href = link.href;
  }, donationTransitionDuration);
}

function runArrivalTransition() {
  const previousMode = sessionStorage.getItem("cantohub:last-mode");
  sessionStorage.setItem("cantohub:last-mode", currentMode);

  if (currentMode === "discover" && previousMode && previousMode !== "discover") {
    topbar?.classList.add("is-arrival-held");
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        document.documentElement.classList.remove("pending-discover-arrival");
        topbar?.classList.remove("is-arrival-held");
        topbar?.classList.add("is-entering-discover");
      });
    });
    window.setTimeout(() => {
      topbar?.classList.remove("is-entering-discover");
    }, 620);
  } else {
    document.documentElement.classList.remove("pending-discover-arrival");
  }
}

function updateTopbarState() {
  topbar?.classList.toggle("is-scrolled", window.scrollY > 12);
}

function updateDonationScrollState() {
  if (!document.querySelector(".donation-bubble")) {
    return;
  }

  document.body.classList.add("is-donation-scrolling");
  window.clearTimeout(donationScrollTimer);
  donationScrollTimer = window.setTimeout(() => {
    document.body.classList.remove("is-donation-scrolling");
  }, 220);
}

function closeActionMenus(exceptMenu = null) {
  actionMenus.forEach((menu) => {
    if (menu !== exceptMenu) {
      menu.open = false;
    }
  });
  updateActionOpenState();
}

function updateActionOpenState() {
  topbar?.classList.toggle("has-open-actions", [...actionMenus].some((menu) => menu.open));
}

updateTopbarState();
setModeFocus(currentModeIndex());
runArrivalTransition();
window.addEventListener("scroll", updateTopbarState, { passive: true });
window.addEventListener("scroll", updateDonationScrollState, { passive: true });
window.addEventListener("load", () => {
  window.setTimeout(hidePageLoader, 180);
});

modeLinks.forEach((link, index) => {
  link.addEventListener("mouseenter", () => setModeFocus(index));
  link.addEventListener("focus", () => setModeFocus(index));
  link.addEventListener("click", (event) => {
    setModeFocus(index);
    topbar?.classList.add("is-switching");

    const targetMode = pageModeFromUrl(link.href);
    const shouldAnimatePageSwitch =
      targetMode !== currentMode &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.button === 0;

    if (!shouldAnimatePageSwitch) {
      sessionStorage.setItem("cantohub:last-mode", currentMode);
      return;
    }

    sessionStorage.setItem("cantohub:last-mode", currentMode);

    if (currentMode === "discover" && targetMode !== "discover") {
      event.preventDefault();
      closeActionMenus();
      showPageLoader(targetMode === "study" ? "Opening Study" : "Opening Map");
      topbar?.classList.add("is-leaving-discover");
      window.setTimeout(() => {
        window.location.href = link.href;
      }, transitionDuration);
      return;
    }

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

function isPlainLeftClick(event) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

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
  closeActionMenus();
  sessionStorage.setItem("cantohub:last-mode", currentMode);
  showPageLoader(label);
  topbar?.classList.add("is-switching");
  window.setTimeout(() => {
    window.location.href = link.href;
  }, transitionDuration);
}

document.querySelectorAll('.action-links a, .action-menu nav a').forEach((link) => {
  link.addEventListener("click", (event) => runLibraryTransition(link, event));
});

modeTabs?.addEventListener("mouseleave", () => setModeFocus(currentModeIndex()));
modeTabs?.addEventListener("focusout", (event) => {
  if (!modeTabs.contains(event.relatedTarget)) {
    setModeFocus(currentModeIndex());
  }
});

actionMenus.forEach((menu) => {
  menu.addEventListener("toggle", () => {
    if (menu.open) {
      closeActionMenus(menu);
    }
    updateActionOpenState();
  });
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".action-menu")) {
    closeActionMenus();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeActionMenus();
  }
});

document.querySelectorAll(".donation-bubble").forEach((link) => {
  link.addEventListener("pointerenter", preloadDonationPage, { once: true });
  link.addEventListener("focus", preloadDonationPage, { once: true });
  link.addEventListener("touchstart", preloadDonationPage, { once: true, passive: true });
  link.addEventListener("click", (event) => runDonationTransition(link, event));
});
