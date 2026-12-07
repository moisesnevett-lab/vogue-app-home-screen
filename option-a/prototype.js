const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");

const panelDescriptions = {
  hero: "Vogue cover story: Zendaya Is Still Figuring It All Out",
  "first-stories": "Anya Taylor-Joy Brings Naked Dressing to Arrakis",
  "runway-and-shopping": "Runway and shopping stories",
  "beauty-and-recommended-heading": "Veruschka’s best beauty looks, followed by Recommended for You",
  "latest-stories": "Latest Stories",
  "more-stories": "More stories from Vogue",
};

const cardDescriptions = [
  "When Harry Met the Knicks",
  "Let’s Discuss Dior’s Dublin Show!",
  "Lupita Nyong’o, Zendaya, and other guests",
  "Heated Rivalry and Emily in Paris",
];

function artwork(src, width, height, alt, lazy = false) {
  const image = new Image(width, height);
  image.alt = alt;
  image.draggable = false;
  image.loading = lazy ? "lazy" : "eager";
  image.src = src;
  return image;
}

function animate(element, keyframes, duration) {
  if (motionPreference.matches) return null;
  return element.animate(keyframes, { duration, easing: "ease-out" });
}

const tabVelocityWindowMs = 90;

function rememberTabMotion(samples, event) {
  samples.push({ x: event.clientX, time: event.timeStamp });
  while (samples.length > 2 && event.timeStamp - samples[1].time > tabVelocityWindowMs) {
    samples.shift();
  }
}

function tabReleaseVelocity(samples, releaseTime, scale) {
  const last = samples.at(-1);
  if (releaseTime - last.time > 70) return 0;
  const first = samples.find(({ time }) => last.time - time <= tabVelocityWindowMs);
  const elapsed = Math.max(12, last.time - first.time);
  const velocity = (first.x - last.x) / (elapsed * scale);
  return Math.max(-2.4, Math.min(2.4, velocity));
}

function enableMouseRailDrag(rail) {
  let drag;

  rail.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, offset: rail.scrollLeft };
    rail.setPointerCapture(event.pointerId);
  });
  rail.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    if (Math.abs(dx) > 4) rail.classList.add("is-dragging");
    if (rail.classList.contains("is-dragging")) rail.scrollLeft = drag.offset - dx;
  });
  rail.addEventListener("lostpointercapture", () => {
    drag = undefined;
    rail.classList.remove("is-dragging");
  });
}

function buildRail(region) {
  const rail = document.createElement("div");
  rail.id = region.id;
  rail.className = "recommendation-rail";
  rail.setAttribute("role", "region");
  rail.setAttribute("aria-label", "Recommended for You");
  rail.tabIndex = 0;
  rail.style.setProperty("--rail-padding", region.horizontalPadding);
  rail.style.setProperty("--card-gap", region.gap);

  const track = document.createElement("div");
  track.className = "recommendation-track";
  for (const [index, card] of region.cards.entries()) {
    const image = artwork(card.asset, card.width, card.height, cardDescriptions[index], true);
    image.style.setProperty("--card-width", card.width);
    track.append(image);
  }
  rail.append(track);
  rail.scrollLeft = region.initialOffset;
  enableMouseRailDrag(rail);
  return rail;
}

function mountLatestStories(feed, scroller, continuation, fadeMs) {
  const end = document.createElement("div");
  end.className = "story-feed-end";
  end.setAttribute("aria-hidden", "true");
  feed.append(end);

  function placeholder(kind) {
    const { asset, width, height } = continuation[kind];
    const image = artwork(asset, width, height, "");
    image.className = "feed-image";
    image.dataset.placeholder = kind;
    return image;
  }

  let storyCount = continuation.firstBatchStories;
  const revealThreshold = 0.04;
  const observer = new IntersectionObserver((entries) => {
    if (!end.isConnected) return;

    for (const { target, intersectionRatio } of entries) {
      if (target === end || intersectionRatio < revealThreshold ||
          !target.classList.contains("is-awaiting-reveal")) continue;
      observer.unobserve(target);
      target.classList.remove("is-awaiting-reveal");
      animate(target, [{ opacity: 0 }, { opacity: 1 }], fadeMs);
    }
    if (!entries.some(({ target, isIntersecting }) => target === end && isIntersecting)) return;

    const batch = document.createElement("div");
    batch.className = "story-feed-batch is-awaiting-reveal";
    batch.setAttribute("aria-hidden", "true");
    for (let i = 0; i < storyCount; i += 1) {
      batch.append(placeholder("story"));
    }
    batch.append(placeholder("ad"));
    end.before(batch);
    observer.observe(batch);

    storyCount = continuation.storiesPerAd;
    // Recheck the marker at its new position after growing the feed.
    observer.unobserve(end);
    observer.observe(end);
  }, { root: scroller, threshold: [0, revealThreshold] });
  observer.observe(end);
  return () => observer.disconnect();
}

function buildPrototype(viewport, option) {
  const shell = document.querySelector(".prototype");
  const scroller = document.querySelector(".scroller");
  const strip = document.querySelector(".secondary-tabs");
  const track = document.querySelector(".tab-track");
  const feed = document.querySelector(".feed");
  const { secondaryTabs, pages, transitions, regions, behavior, animation } = option;
  const { tabs, cycleWidth } = secondaryTabs;
  const { directionThresholdCssPx, durationMs: stripSlideMs } = secondaryTabs.reentry;
  const tabsById = new Map(tabs.map((tab) => [tab.id, tab]));
  const regionsById = new Map(regions.map((region) => [region.id, region]));
  const buttonsByTab = new Map(tabs.map((tab) => [tab.id, []]));
  const tabCenter = (tab) => tab.cycleX + tab.width / 2;
  const normalizeCenter = (center) => cycleWidth + ((center % cycleWidth) + cycleWidth) % cycleWidth;
  const canvasScale = () => strip.getBoundingClientRect().width / viewport.width;
  const stripTransform = (center) => `translateX(calc(${viewport.width / 2 - center} * var(--unit)))`;

  let selectedId = option.initialState;
  let stripCenter = normalizeCenter(tabCenter(tabsById.get(secondaryTabs.defaultCentered)));
  let centring;
  let stripGlideFrame = null;
  let feedFade;
  let disconnectContinuation;
  let stripScrollAnchor = 0;

  shell.style.setProperty("--design-width", viewport.width);
  shell.style.setProperty("--max-width", `${viewport.maxContentWidth}px`);
  strip.style.setProperty("--strip-slide-duration", `${stripSlideMs}ms`);
  track.style.setProperty("--track-width", cycleWidth * 3 - secondaryTabs.gap);
  track.style.setProperty("--strip-height", secondaryTabs.height);

  function menuLink(label) {
    const link = document.createElement("a");
    link.href = behavior.menuHref;
    link.setAttribute("aria-label", label);
    return link;
  }

  for (const layer of option.fixedLayers) {
    const bar = document.getElementById(layer.id);
    const image = artwork(layer.asset, layer.width, layer.height, layer.edge === "top" ? "Vogue" : "");
    if (layer.edge === "bottom") {
      const link = menuLink("Return to the prototype menu from the bottom tabs");
      link.className = "bottom-menu-target";
      link.append(image);
      bar.append(link);
    } else {
      bar.append(image);
    }
  }
  const logo = menuLink("Vogue: return to the prototype menu");
  logo.id = "vogue-logo-target";
  const logoTarget = behavior.vogueLogoHotspot;
  for (const [cssProperty, coordinate] of Object.entries({ left: "x", top: "y", width: "width", height: "height" })) {
    logo.style.setProperty(cssProperty, `calc(${logoTarget.bounds[coordinate]} * var(--unit))`);
  }
  document.getElementById(logoTarget.layerId).append(logo);

  // Keep the viewport over the middle copy and use the outer copies to bridge seams.
  for (let copy = 0; copy < 3; copy += 1) {
    for (const tab of tabs) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary-tab";
      button.dataset.tabId = tab.id;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-label", tab.label);
      button.setAttribute("aria-controls", feed.id);
      button.style.setProperty("--tab-x", tab.cycleX + copy * cycleWidth);
      button.style.setProperty("--tab-width", tab.width);

      const active = artwork(tab.active, tab.width, tab.height, "");
      active.className = "tab-active";
      const inactive = artwork(tab.inactive, tab.width, tab.height, "");
      inactive.className = "tab-inactive";
      button.append(inactive, active);
      track.append(button);
      buttonsByTab.get(tab.id).push(button);
    }
  }

  function closestCopy(tab, center) {
    return Math.round((center - tabCenter(tab)) / cycleWidth);
  }

  function updateTabButtons() {
    const hadTabFocus = track.contains(document.activeElement);
    for (const tab of tabs) {
      const selected = tab.id === selectedId;
      const closest = closestCopy(tab, stripCenter);
      for (const [copy, button] of buttonsByTab.get(tab.id).entries()) {
        button.setAttribute("aria-selected", String(selected));
        button.setAttribute("aria-hidden", String(copy !== closest));
        button.tabIndex = selected && copy === closest ? 0 : -1;
      }
    }
    if (hadTabFocus) {
      const selected = tabsById.get(selectedId);
      buttonsByTab.get(selectedId)[closestCopy(selected, stripCenter)].focus({ preventScroll: true });
    }
  }

  function setStripCenter(center) {
    stripCenter = normalizeCenter(center);
    track.style.transform = stripTransform(stripCenter);
  }

  function stopStripGlide() {
    if (stripGlideFrame === null) return;
    cancelAnimationFrame(stripGlideFrame);
    stripGlideFrame = null;
    updateTabButtons();
  }

  function glideStrip(velocity) {
    if (motionPreference.matches || Math.abs(velocity) < 0.075) return;
    const decayMs = 150;
    let lastTime = performance.now();

    function step(now) {
      const elapsed = Math.max(0, now - lastTime);
      const nextVelocity = velocity * Math.exp(-elapsed / decayMs);
      setStripCenter(stripCenter + (velocity - nextVelocity) * decayMs);
      velocity = nextVelocity;
      lastTime = now;

      if (Math.abs(velocity) >= 0.025) {
        stripGlideFrame = requestAnimationFrame(step);
      } else {
        stripGlideFrame = null;
        updateTabButtons();
      }
    }
    stripGlideFrame = requestAnimationFrame(step);
  }

  function stopCentring() {
    if (!centring) return;
    const translateX = new DOMMatrixReadOnly(getComputedStyle(track).transform).m41;
    centring.cancel();
    centring = null;
    setStripCenter(viewport.width / 2 - translateX / canvasScale());
  }

  function centreTab(tab) {
    stopStripGlide();
    stopCentring();
    const start = stripCenter;
    const destination = tabCenter(tab) + closestCopy(tab, start) * cycleWidth;
    setStripCenter(destination);
    if (Math.abs(destination - start) > 0.1) {
      centring = animate(track, [
        { transform: stripTransform(start) },
        { transform: stripTransform(destination) },
      ], animation.pageFadeMs);
      if (centring) centring.onfinish = () => { centring = null; };
    }
    updateTabButtons();
  }

  function renderFeed(tab, fade) {
    const page = pages[tab.pageId];
    disconnectContinuation?.();
    disconnectContinuation = undefined;
    feed.setAttribute("aria-label", tab.label);
    feed.dataset.pageId = tab.pageId;
    feedFade?.cancel();
    if (page.segments) {
      feed.replaceChildren(...page.segments.map((segment, index) => {
        if (segment.kind === "region") return buildRail(regionsById.get(segment.regionId));
        const image = artwork(segment.asset, segment.width, segment.height, segment.alt ?? panelDescriptions[segment.id], index > 0);
        image.className = "feed-image";
        image.dataset.segment = segment.id;
        return image;
      }));
    } else {
      const image = artwork(page.bodyAsset, page.bodySize.width, page.bodySize.height, `${tab.label} feed schematic`);
      image.className = "feed-image";
      feed.replaceChildren(image);
    }
    if (page.continuation) {
      disconnectContinuation = mountLatestStories(feed, scroller, page.continuation, animation.pageFadeMs);
    }
    if (fade) feedFade = animate(feed, [{ opacity: 0 }, { opacity: 1 }], animation.pageFadeMs);
  }

  function setStripVisible(visible) {
    if (!visible) stopStripGlide();
    strip.classList.toggle("is-hidden", !visible);
    strip.inert = !visible;
  }

  function selectTab(id) {
    const tab = tabsById.get(id);
    const changed = id !== selectedId;
    selectedId = id;
    if (changed) {
      stripScrollAnchor = 0;
      setStripVisible(true);
      scroller.scrollTop = 0;
      renderFeed(tab, true);
    }
    centreTab(tab);
  }

  let tabDrag;
  let suppressTabClick = false;

  strip.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressTabClick = false;
    stopStripGlide();
    stopCentring();
    tabDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, center: stripCenter, dragging: false, samples: [] };
    rememberTabMotion(tabDrag.samples, event);
  });
  window.addEventListener("pointermove", (event) => {
    if (tabDrag?.id !== event.pointerId) return;
    const dx = event.clientX - tabDrag.x;
    const dy = event.clientY - tabDrag.y;
    if (!tabDrag.dragging && Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
      tabDrag.dragging = true;
      strip.setPointerCapture(event.pointerId);
      strip.classList.add("is-dragging");
    }
    if (tabDrag.dragging) {
      setStripCenter(tabDrag.center - dx / canvasScale());
      rememberTabMotion(tabDrag.samples, event);
    }
  });
  function endTabDrag(event) {
    if (tabDrag?.id !== event.pointerId) return;
    suppressTabClick = tabDrag.dragging ||
      Math.hypot(event.clientX - tabDrag.x, event.clientY - tabDrag.y) > 6;
    const velocity = tabDrag.dragging && event.type === "pointerup"
      ? tabReleaseVelocity(tabDrag.samples, event.timeStamp, canvasScale())
      : 0;
    tabDrag = undefined;
    strip.classList.remove("is-dragging");
    updateTabButtons();
    glideStrip(velocity);
  }
  window.addEventListener("pointerup", endTabDrag);
  window.addEventListener("pointercancel", endTabDrag);

  strip.addEventListener("click", (event) => {
    const button = event.target.closest(".secondary-tab");
    if (event.detail > 0 && suppressTabClick) {
      event.preventDefault();
      return;
    }
    if (button) selectTab(button.dataset.tabId);
  });
  strip.addEventListener("keydown", (event) => {
    const destinations = {
      ArrowLeft: transitions[selectedId].contentSwipeRight,
      ArrowRight: transitions[selectedId].contentSwipeLeft,
      Home: tabs[0].id,
      End: tabs.at(-1).id,
    };
    if (!Object.hasOwn(destinations, event.key)) return;
    event.preventDefault();
    selectTab(destinations[event.key]);
  });

  const { minDistanceCssPx, directionRatio } = behavior.bodySwipe;
  let bodySwipe;
  feed.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || event.target.closest(".recommendation-rail")) return;
    bodySwipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  window.addEventListener("pointerup", (event) => {
    if (bodySwipe?.id !== event.pointerId) return;
    const dx = event.clientX - bodySwipe.x;
    const dy = event.clientY - bodySwipe.y;
    bodySwipe = undefined;
    if (Math.abs(dx) < minDistanceCssPx || Math.abs(dx) < Math.abs(dy) * directionRatio) return;
    const direction = dx < 0 ? "contentSwipeLeft" : "contentSwipeRight";
    selectTab(transitions[selectedId][direction]);
  });
  window.addEventListener("pointercancel", (event) => {
    if (bodySwipe?.id === event.pointerId) bodySwipe = undefined;
  });

  scroller.addEventListener("scroll", () => {
    // Safari can report positions beyond either end during rubber-band scrolling.
    const maxTop = scroller.scrollHeight - scroller.clientHeight;
    const top = Math.max(0, Math.min(scroller.scrollTop, maxTop));
    if (top === 0) {
      stripScrollAnchor = 0;
      setStripVisible(true);
      return;
    }

    // Accumulate small changes from the last low or high point before switching.
    const hidden = strip.inert;
    stripScrollAnchor = hidden ? Math.max(stripScrollAnchor, top) : Math.min(stripScrollAnchor, top);
    const distance = hidden ? stripScrollAnchor - top : top - stripScrollAnchor;
    if (distance < directionThresholdCssPx) return;

    setStripVisible(hidden);
    stripScrollAnchor = top;
  }, { passive: true });

  motionPreference.addEventListener("change", () => {
    if (!motionPreference.matches) return;
    stopStripGlide();
    centring?.cancel();
    centring = null;
    feedFade?.cancel();
  });

  setStripCenter(stripCenter);
  updateTabButtons();
  renderFeed(tabsById.get(selectedId), false);
}

try {
  const response = await fetch("./manifest.json");
  if (!response.ok) throw new Error(`Manifest request returned ${response.status}`);
  const manifest = await response.json();
  buildPrototype(manifest.viewport, manifest.prototypes[0]);
} catch (error) {
  document.getElementById("load-error").hidden = false;
  console.error(error);
}
