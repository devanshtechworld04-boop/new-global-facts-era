const FREE_CAT_LIMIT = 15;
const UNLOCK_STEP = 15;
const PAGE_SIZE = 25;

// Google Official Test IDs (Testing పూర్తయ్యాక మీ Real AdMob Unit IDs మార్చండి)
const AD_IDS = {
  appOpen: "ca-app-pub-3940256099942544/9257395921",
  banner: "ca-app-pub-3940256099942544/6300978111",
  interstitial: "ca-app-pub-3940256099942544/1033173712",
  rewarded: "ca-app-pub-3940256099942544/5224354917",
  rewardedInterstitial: "ca-app-pub-3940256099942544/5354046379"
};

let manifest = { totalFacts: 0, chunkSize: 2500, categories: [] };
let dailyPool = [];
let chunkCache = {};
let activeCat = null;
let activePage = 1;
let shuffleCount = 0;
let currentRandomFact = null;
let currentScratchFact = null;
let pendingRewardCallback = null;
let lastAppOpenTime = 0;

const todayKey = new Date().toISOString().slice(0, 10);

function getCredits() { return parseInt(localStorage.getItem("ngfe_credits") || "0", 10); }
function addCredits(n) {
  const updated = getCredits() + n;
  localStorage.setItem("ngfe_credits", String(updated));
  document.getElementById("creditCount").textContent = updated;
}
function getCatUnlocked(catId) {
  return Math.max(FREE_CAT_LIMIT, parseInt(localStorage.getItem(`ngfe_cat_${catId}`) || "0", 10));
}
function setCatUnlocked(catId, val) {
  if (val > getCatUnlocked(catId)) localStorage.setItem(`ngfe_cat_${catId}`, String(val));
}

function getAdMob() { return window.Capacitor?.Plugins?.AdMob || null; }

async function initAllAds() {
  const AdMob = getAdMob();
  if (!AdMob) return;
  try {
    await AdMob.initialize({ initializeForTesting: true });
    await AdMob.showBanner({
      adId: AD_IDS.banner,
      adSize: "ADAPTIVE_BANNER",
      position: "BOTTOM_CENTER",
      margin: 0,
      isTesting: true
    });
    await triggerAppOpenAd();
  } catch (e) {
    console.warn("AdMob init:", e);
  }
}

async function triggerAppOpenAd() {
  const AdMob = getAdMob();
  if (!AdMob) return;
  const now = Date.now();
  if (now - lastAppOpenTime < 45000) return;
  lastAppOpenTime = now;
  try {
    const res = await AdMob.loadAppOpen({ adId: AD_IDS.appOpen });
    const check = await AdMob.isAppOpenLoaded({ adId: res?.adUnitId || AD_IDS.appOpen });
    if (check?.value) {
      await AdMob.showAppOpen({ adId: res?.adUnitId || AD_IDS.appOpen });
    }
  } catch (_) {}
}

async function triggerInterstitialAd() {
  const AdMob = getAdMob();
  if (!AdMob) return;
  try {
    await AdMob.prepareInterstitial({ adId: AD_IDS.interstitial, isTesting: true });
    await AdMob.showInterstitial();
  } catch (_) {}
}

function triggerRewardedInterstitialAd() {
  return new Promise(async (resolve) => {
    const AdMob = getAdMob();
    if (!AdMob) { resolve(true); return; }
    let rewarded = false;
    let done = false;
    const handles = [];
    const finish = async (ok) => {
      if (done) return;
      done = true;
      for (const h of handles) { try { await h.remove(); } catch (_) {} }
      resolve(ok);
    };
    try {
      handles.push(await AdMob.addListener("onRewardInterstitialAdReward", () => { rewarded = true; }));
      handles.push(await AdMob.addListener("onRewardInterstitialAdDismissed", () => finish(rewarded)));
      handles.push(await AdMob.addListener("onRewardInterstitialAdFailedToLoad", () => finish(false)));
      await AdMob.prepareRewardInterstitialAd({ adId: AD_IDS.rewardedInterstitial, isTesting: true });
      await AdMob.showRewardInterstitialAd();
    } catch (_) {
      await finish(false);
    }
  });
}

function triggerStrictRewardedAd(onStatus) {
  return new Promise(async (resolve) => {
    const AdMob = getAdMob();
    if (!AdMob) {
      onStatus("Install Android APK to watch Rewarded Video Ad.");
      resolve(false);
      return;
    }
    let earned = false;
    let settled = false;
    const handles = [];
    const finish = async (ok) => {
      if (settled) return;
      settled = true;
      for (const h of handles) { try { await h.remove(); } catch (_) {} }
      resolve(ok);
    };
    try {
      onStatus("Loading Rewarded Ad...");
      handles.push(await AdMob.addListener("onRewardedVideoAdReward", () => { earned = true; }));
      handles.push(await AdMob.addListener("onRewardedVideoAdDismissed", () => {
        if (earned) finish(true);
        else { onStatus("Ad closed early! Watch full video to unlock."); finish(false); }
      }));
      handles.push(await AdMob.addListener("onRewardedVideoAdFailedToLoad", () => {
        onStatus("Ad failed to load. Check internet & retry."); finish(false);
      }));
      handles.push(await AdMob.addListener("onRewardedVideoAdFailedToShow", () => {
        onStatus("Unable to play ad. Try again."); finish(false);
      }));
      await AdMob.prepareRewardVideoAd({ adId: AD_IDS.rewarded, isTesting: true });
      onStatus("Playing video ad...");
      await AdMob.showRewardVideoAd();
    } catch (_) {
      onStatus("Internet required for Rewarded Ad.");
      await finish(false);
    }
  });
}

async function setupDailyNotifications(testImmediate = false) {
  const LocalNotifications = window.Capacitor?.Plugins?.LocalNotifications;
  if (!LocalNotifications) {
    if (testImmediate) alert("Notifications work inside installed Android APK!");
    return;
  }
  try {
    const perm = await LocalNotifications.requestPermissions();
    if (perm.display !== "granted") return;

    await LocalNotifications.createChannel({
      id: "daily_facts_era",
      name: "Daily Global Facts",
      description: "Daily facts & streak alerts",
      importance: 4
    });

    const pending = await LocalNotifications.getPending();
    if (pending?.notifications?.length) {
      await LocalNotifications.cancel({ notifications: pending.notifications });
    }

    const scheduleList = [];
    if (testImmediate) {
      const sample = dailyPool[0] || { f: "A day on Venus is longer than a year on Venus!" };
      scheduleList.push({
        id: 999,
        title: "🌍 New Global Facts Era",
        body: sample.f.slice(0, 110),
        channelId: "daily_facts_era",
        schedule: { at: new Date(Date.now() + 4000) }
      });
    }

    for (let d = 1; d <= 10; d++) {
      const mFact = dailyPool[(d * 2) % Math.max(1, dailyPool.length)] || { f: "Discover today's verified global fact!" };
      const eFact = dailyPool[(d * 2 + 1) % Math.max(1, dailyPool.length)] || { f: "Your free daily Spin & Scratch cards are ready!" };

      const morning = new Date();
      morning.setDate(morning.getDate() + d);
      morning.setHours(9, 0, 0, 0);

      const evening = new Date();
      evening.setDate(evening.getDate() + d);
      evening.setHours(19, 30, 0, 0);

      scheduleList.push(
        {
          id: d * 10 + 1,
          title: "☀️ Daily Fact of the Era",
          body: mFact.f.slice(0, 115),
          channelId: "daily_facts_era",
          schedule: { at: morning }
        },
        {
          id: d * 10 + 2,
          title: "🎡 Free Spin & Scratch Ready!",
          body: eFact.f.slice(0, 115),
          channelId: "daily_facts_era",
          schedule: { at: evening }
        }
      );
    }

    await LocalNotifications.schedule({ notifications: scheduleList });
    if (testImmediate) alert("✅ Daily Notifications set! Test alert arrives in 4 seconds.");
  } catch (err) {
    console.warn("Notifications:", err);
  }
}

async function bootstrapData() {
  document.getElementById("creditCount").textContent = getCredits();
  document.getElementById("todayDateLabel").textContent = new Date().toDateString();

  const lastVisit = localStorage.getItem("ngfe_last_visit");
  let streak = parseInt(localStorage.getItem("ngfe_streak") || "1", 10);
  if (lastVisit && lastVisit !== todayKey) {
    streak += 1;
    localStorage.setItem("ngfe_streak", String(streak));
  }
  localStorage.setItem("ngfe_last_visit", todayKey);
  document.getElementById("streakCount").textContent = streak;

  try {
    const [mRes, dRes] = await Promise.all([
      fetch("data/manifest.json"),
      fetch("data/daily_pool.json")
    ]);
    manifest = await mRes.json();
    dailyPool = await dRes.json();

    document.getElementById("totalFactsBadge").textContent =
      `${manifest.totalFacts.toLocaleString()} Verified Facts`;

    renderDailyTab();
    renderCategoriesGrid();
    pickRandomFact(false);
    initSpinWheel();
    initScratchCard();
    setupDailyNotifications(false);
  } catch (_) {
    document.getElementById("totalFactsBadge").textContent = "Ready";
  }
}

function renderDailyTab() {
  if (!dailyPool.length) return;
  const daySeed = Math.floor(Date.now() / 86400000);
  const heroFact = dailyPool[daySeed % dailyPool.length];

  document.getElementById("dailyCatTag").textContent = heroFact.c.toUpperCase();
  document.getElementById("dailyTitle").textContent = heroFact.t || "Global Fact Spotlight";
  document.getElementById("dailyText").textContent = heroFact.f;

  document.getElementById("downloadDailyBtn").onclick = () => {
    openStrictModal("Save Daily Fact Card", "Watch 1 Rewarded Ad to generate & save this HD Card.", () => {
      exportFactPng(heroFact.c, daySeed % 9999, heroFact.t, heroFact.f);
    });
  };

  document.getElementById("claimDailyBtn").onclick = async () => {
    const claimedKey = `ngfe_daily_claimed_${todayKey}`;
    if (localStorage.getItem(claimedKey)) {
      alert("Already claimed today's bonus!");
      return;
    }
    const ok = await triggerRewardedInterstitialAd();
    if (ok) {
      localStorage.setItem(claimedKey, "1");
      addCredits(5);
      alert("🔥 +5 Credits added!");
    }
  };

  const list = document.getElementById("dailyList");
  list.innerHTML = "";
  const unlockedDaily = parseInt(localStorage.getItem(`ngfe_daily_drop_${todayKey}`) || "3", 10);

  for (let i = 1; i <= 8; i++) {
    const item = dailyPool[(daySeed + i * 7) % dailyPool.length];
    const unlocked = i <= unlockedDaily;
    const card = document.createElement("div");
    card.className = `fact-card ${unlocked ? "" : "locked"}`;
    if (unlocked) {
      card.innerHTML = `
        <div class="fact-top">
          <span class="fact-idx">DAILY PICK #${i} • ${item.c}</span>
          <span class="pill-free">UNLOCKED</span>
        </div>
        <div class="fact-text">${item.f}</div>
        <div class="card-footer"><button class="mini-dl">⬇ HD Card (Ad)</button></div>
      `;
      card.querySelector(".mini-dl").onclick = () => {
        openStrictModal("Save Fact Card", "Watch 1 Rewarded Ad to save HD PNG.", () => {
          exportFactPng(item.c, i, item.t, item.f);
        });
      };
    } else {
      card.innerHTML = `
        <div class="fact-top">
          <span class="fact-idx">DAILY PICK #${i}</span>
          <span class="pill-lock">🔒 LOCKED</span>
        </div>
        <div class="fact-text blur-txt">Exclusive daily discovery locked behind rewarded ad.</div>
        <button class="btn-gold full-btn">▶ Watch Ad to Unlock All Today's Picks</button>
      `;
      card.querySelector("button").onclick = () => {
        openStrictModal("Unlock Today's Drop", "Watch 1 Rewarded Ad to unlock all 8 daily facts.", () => {
          localStorage.setItem(`ngfe_daily_drop_${todayKey}`, "8");
          renderDailyTab();
        });
      };
    }
    list.appendChild(card);
  }
}
function renderCategoriesGrid(filter = "") {
  const grid = document.getElementById("categoryGrid");
  grid.innerHTML = "";
  manifest.categories
    .filter((c) => c.name.toLowerCase().includes(filter.toLowerCase()))
    .forEach((cat) => {
      const tile = document.createElement("div");
      tile.className = "cat-tile";
      tile.innerHTML = `
        <h4>${cat.name}</h4>
        <div>
          <div class="cat-badge">${cat.count.toLocaleString()} Facts</div>
          <div class="muted">First ${FREE_CAT_LIMIT} Free</div>
        </div>
      `;
      tile.onclick = async () => {
        await triggerInterstitialAd();
        openCategoryReader(cat);
      };
      grid.appendChild(tile);
    });
}

document.getElementById("catSearchInput").oninput = (e) => renderCategoriesGrid(e.target.value);

async function fetchChunkFact(cat, globalIdx) {
  const size = manifest.chunkSize || 2500;
  const cIdx = Math.floor(globalIdx / size) + 1;
  const localIdx = globalIdx % size;
  const key = `${cat.id}_${cIdx}`;
  if (!chunkCache[key]) {
    const res = await fetch(`data/${cat.id}/chunk_${cIdx}.json`);
    chunkCache[key] = await res.json();
  }
  return chunkCache[key][localIdx];
}

async function openCategoryReader(cat) {
  activeCat = cat;
  activePage = 1;
  document.getElementById("catDirectoryView").classList.add("hidden");
  document.getElementById("catReaderView").classList.remove("hidden");
  document.getElementById("activeCatTitle").textContent = cat.name;
  document.getElementById("activeCatStats").textContent = `${cat.count.toLocaleString()} exact facts • First ${FREE_CAT_LIMIT} Free`;

  const totalPages = Math.ceil(cat.count / PAGE_SIZE);
  const sel = document.getElementById("pageSelect");
  sel.innerHTML = "";
  for (let p = 1; p <= totalPages; p++) {
    const o = document.createElement("option");
    o.value = p;
    o.textContent = `${p} / ${totalPages}`;
    sel.appendChild(o);
  }
  sel.onchange = (e) => { activePage = parseInt(e.target.value, 10); renderCategoryPage(); };
  await renderCategoryPage();
}

async function renderCategoryPage() {
  const list = document.getElementById("catFactsList");
  list.innerHTML = `<div class="muted">Loading facts...</div>`;
  const start = (activePage - 1) * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, activeCat.count);
  const unlockedMax = getCatUnlocked(activeCat.id);

  list.innerHTML = "";
  for (let i = start; i < end; i++) {
    const item = await fetchChunkFact(activeCat, i);
    if (!item) continue;
    const num = i + 1;
    const unlocked = num <= unlockedMax;

    const card = document.createElement("div");
    card.className = `fact-card ${unlocked ? "" : "locked"}`;
    if (unlocked) {
      card.innerHTML = `
        <div class="fact-top">
          <span class="fact-idx">FACT #${num.toLocaleString()}</span>
          <span class="pill-free">${num <= FREE_CAT_LIMIT ? "FREE" : "UNLOCKED"}</span>
        </div>
        ${item.t ? `<h4 style="margin-bottom:6px">${item.t}</h4>` : ""}
        <div class="fact-text">${item.f}</div>
        <div class="card-footer"><button class="mini-dl">⬇ HD Card (Ad)</button></div>
      `;
      card.querySelector(".mini-dl").onclick = () => {
        openStrictModal("Save HD Fact Card", "Watch 1 Rewarded Ad to save this HD PNG card.", () => {
          exportFactPng(activeCat.name, num, item.t, item.f);
        });
      };
    } else {
      card.innerHTML = `
        <div class="fact-top">
          <span class="fact-idx">FACT #${num.toLocaleString()}</span>
          <span class="pill-lock">🔒 LOCKED</span>
        </div>
        <div class="fact-text blur-txt">This verified fact is locked. Watch a rewarded ad to unlock immediately.</div>
        <button class="btn-gold full-btn">▶ Watch Ad to Unlock Facts #${unlockedMax + 1}–#${unlockedMax + UNLOCK_STEP}</button>
      `;
      card.querySelector("button").onclick = () => {
        openStrictModal(
          `Unlock Next ${UNLOCK_STEP} Facts`,
          `Watch 1 Rewarded Ad to permanently unlock facts #${unlockedMax + 1} to #${unlockedMax + UNLOCK_STEP}.`,
          () => {
            setCatUnlocked(activeCat.id, unlockedMax + UNLOCK_STEP);
            renderCategoryPage();
          }
        );
      };
    }
    list.appendChild(card);
  }

  const totalPages = Math.ceil(activeCat.count / PAGE_SIZE);
  document.getElementById("pageSelect").value = activePage;
  document.getElementById("pageIndicator").textContent = `${activePage} / ${totalPages}`;
  document.getElementById("prevPageBtn").disabled = activePage <= 1;
  document.getElementById("nextPageBtn").disabled = activePage >= totalPages;
}

document.getElementById("backToCatsBtn").onclick = () => {
  document.getElementById("catReaderView").classList.add("hidden");
  document.getElementById("catDirectoryView").classList.remove("hidden");
};
document.getElementById("prevPageBtn").onclick = () => { if (activePage > 1) { activePage--; renderCategoryPage(); } };
document.getElementById("nextPageBtn").onclick = () => {
  if (activePage < Math.ceil(activeCat.count / PAGE_SIZE)) { activePage++; renderCategoryPage(); }
};

function pickRandomFact(countShuffle = true) {
  if (!dailyPool.length) return;
  if (countShuffle) {
    shuffleCount++;
    document.getElementById("shuffleCounter").textContent = `Shuffles: ${shuffleCount}`;
    if (shuffleCount % 3 === 0) triggerInterstitialAd();
  }
  currentRandomFact = dailyPool[Math.floor(Math.random() * dailyPool.length)];
  document.getElementById("randomCatBadge").textContent = currentRandomFact.c.toUpperCase();
  document.getElementById("randomTitle").textContent = currentRandomFact.t || "Did You Know?";
  document.getElementById("randomBody").textContent = currentRandomFact.f;
}

document.getElementById("shuffleFactBtn").onclick = () => pickRandomFact(true);
document.getElementById("downloadRandomBtn").onclick = () => {
  if (!currentRandomFact) return;
  openStrictModal("Save Random Fact Card", "Watch 1 Rewarded Ad to save HD PNG.", () => {
    exportFactPng(currentRandomFact.c, shuffleCount + 1, currentRandomFact.t, currentRandomFact.f);
  });
};
document.getElementById("unlockMegaBtn").onclick = () => {
  openStrictModal("Unlock Rare Mega-Fact", "Watch 1 Rewarded Ad to reveal a Rare Fact + 10 Credits.", () => {
    addCredits(10);
    pickRandomFact(false);
    document.getElementById("randomCatBadge").textContent = "👑 RARE MEGA-FACT (+10 CREDITS)";
  });
};

const WHEEL_PRIZES = ["+15 Credits", "Rare Fact", "+25 Credits", "Golden Fact", "+10 Credits", "Mega Fact"];
const WHEEL_COLORS = ["#10b981", "#1e293b", "#f59e0b", "#0f172a", "#059669", "#d97706"];
let wheelAngle = 0;
let isSpinning = false;

function initSpinWheel() { drawWheel(); updateSpinBtn(); }
function drawWheel() {
  const canvas = document.getElementById("spinCanvas");
  const ctx = canvas.getContext("2d");
  const arc = (2 * Math.PI) / WHEEL_PRIZES.length;
  ctx.clearRect(0, 0, 300, 300);
  WHEEL_PRIZES.forEach((label, i) => {
    const start = wheelAngle + i * arc;
    ctx.beginPath();
    ctx.moveTo(150, 150);
    ctx.arc(150, 150, 144, start, start + arc);
    ctx.fillStyle = WHEEL_COLORS[i];
    ctx.fill();
    ctx.strokeStyle = "#fbbf24";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.save();
    ctx.translate(150, 150);
    ctx.rotate(start + arc / 2);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText(label, 52, 5);
    ctx.restore();
  });
}

function hasFreeSpinToday() { return !localStorage.getItem(`ngfe_free_spin_${todayKey}`); }
function updateSpinBtn() {
  const btn = document.getElementById("spinActionBtn");
  const txt = document.getElementById("spinQuotaText");
  if (hasFreeSpinToday()) {
    txt.textContent = "1 Free Spin available today!";
    btn.textContent = "🎡 Spin Now (Free)";
  } else {
    txt.textContent = "Free daily spin used. Watch Ad for unlimited spins!";
    btn.textContent = "▶ Watch Ad & Spin Wheel";
  }
}

function runWheelAnimation() {
  if (isSpinning) return;
  isSpinning = true;
  const target = wheelAngle + (5 + Math.random() * 4) * 2 * Math.PI;
  const start = wheelAngle;
  const duration = 3000;
  const t0 = performance.now();
  function frame(now) {
    const p = Math.min(1, (now - t0) / duration);
    wheelAngle = start + (target - start) * (1 - Math.pow(1 - p, 3));
    drawWheel();
    if (p < 1) requestAnimationFrame(frame);
    else {
      isSpinning = false;
      const fact = dailyPool[Math.floor(Math.random() * dailyPool.length)] || { f: "Knowledge is power!" };
      const prize = WHEEL_PRIZES[Math.floor(Math.random() * WHEEL_PRIZES.length)];
      document.getElementById("spinPrizeBadge").textContent = `WON: ${prize.toUpperCase()}`;
      document.getElementById("spinFactText").textContent = fact.f;
      document.getElementById("spinResultCard").classList.remove("hidden");
    }
  }
  requestAnimationFrame(frame);
}

document.getElementById("spinActionBtn").onclick = () => {
  if (hasFreeSpinToday()) {
    localStorage.setItem(`ngfe_free_spin_${todayKey}`, "1");
    updateSpinBtn();
    runWheelAnimation();
  } else {
    openStrictModal("Unlock Bonus Spin", "Watch 1 Rewarded Ad to spin the Lucky Fact Wheel!", () => runWheelAnimation());
  }
};

document.getElementById("claimSpinRewardBtn").onclick = async () => {
  const ok = await triggerRewardedInterstitialAd();
  if (ok) {
    addCredits(15);
    document.getElementById("spinResultCard").classList.add("hidden");
    alert("🎉 +15 Credits claimed!");
  }
};

function getFreeScratchLeft() {
  return Math.max(0, 2 - parseInt(localStorage.getItem(`ngfe_scratch_used_${todayKey}`) || "0", 10));
}
function initScratchCard() { loadNewScratchFact(); updateScratchUI(); }
function updateScratchUI() {
  const left = getFreeScratchLeft();
  document.getElementById("scratchQuotaText").textContent =
    left > 0 ? `${left} Free Scratch Card(s) left today` : "Free cards finished — Watch Ad for new Card";
  document.getElementById("nextScratchBtn").textContent =
    left > 0 ? "🪙 Next Free Scratch Card" : "▶ Watch Ad for New Scratch Card";
}

function loadNewScratchFact() {
  currentScratchFact = dailyPool[Math.floor(Math.random() * dailyPool.length)] || { c: "WORLD", f: "Octopuses have three hearts and blue blood." };
  document.getElementById("scratchCatLabel").textContent = currentScratchFact.c.toUpperCase();
  document.getElementById("scratchSecretText").textContent = currentScratchFact.f;

  const canvas = document.getElementById("scratchCanvas");
  const ctx = canvas.getContext("2d");
  ctx.globalCompositeOperation = "source-over";
  const grad = ctx.createLinearGradient(0, 0, 340, 220);
  grad.addColorStop(0, "#f59e0b");
  grad.addColorStop(0.5, "#fde68a");
  grad.addColorStop(1, "#d97706");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 340, 220);

  ctx.fillStyle = "#1e1b18";
  ctx.font = "bold 20px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("🪙 SCRATCH HERE TO REVEAL", 170, 115);

  let revealedOnce = false;
  const scratchAt = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 340;
    const y = ((clientY - rect.top) / rect.height) * 220;
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(x, y, 26, 0, Math.PI * 2);
    ctx.fill();
    if (!revealedOnce) {
      revealedOnce = true;
      setTimeout(() => triggerInterstitialAd(), 2200);
    }
  };

  canvas.onmousemove = (e) => { if (e.buttons === 1) scratchAt(e.clientX, e.clientY); };
  canvas.ontouchmove = (e) => { e.preventDefault(); scratchAt(e.touches[0].clientX, e.touches[0].clientY); };
}

document.getElementById("nextScratchBtn").onclick = () => {
  const left = getFreeScratchLeft();
  if (left > 0) {
    const used = parseInt(localStorage.getItem(`ngfe_scratch_used_${todayKey}`) || "0", 10);
    localStorage.setItem(`ngfe_scratch_used_${todayKey}`, String(used + 1));
    loadNewScratchFact();
    updateScratchUI();
  } else {
    openStrictModal("Unlock New Scratch Card", "Watch 1 Rewarded Ad for a fresh Mystery Card.", () => loadNewScratchFact());
  }
};

document.getElementById("downloadScratchBtn").onclick = () => {
  if (!currentScratchFact) return;
  openStrictModal("Save Mystery Fact Card", "Watch 1 Rewarded Ad to save HD PNG.", () => {
    exportFactPng(currentScratchFact.c, 777, "", currentScratchFact.f);
  });
};

function openStrictModal(title, desc, onRewardSuccess) {
  pendingRewardCallback = onRewardSuccess;
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalDesc").textContent = desc;
  document.getElementById("adStatusMsg").textContent = "";
  document.getElementById("confirmWatchAdBtn").disabled = false;
  document.getElementById("adModal").classList.remove("hidden");
}

document.getElementById("cancelModalBtn").onclick = () => {
  document.getElementById("adModal").classList.add("hidden");
  pendingRewardCallback = null;
};

document.getElementById("confirmWatchAdBtn").onclick = async () => {
  const btn = document.getElementById("confirmWatchAdBtn");
  const status = document.getElementById("adStatusMsg");
  btn.disabled = true;
  const ok = await triggerStrictRewardedAd((msg) => { status.textContent = msg; });
  btn.disabled = false;
  if (ok && pendingRewardCallback) {
    const cb = pendingRewardCallback;
    pendingRewardCallback = null;
    document.getElementById("adModal").classList.add("hidden");
    cb();
  }
};

// Native Android Save/Share + Browser Fallback
async function exportFactPng(catName, num, title, text) {
  const canvas = document.getElementById("exportCanvas");
  const ctx = canvas.getContext("2d");
  const g = ctx.createLinearGradient(0, 0, 1080, 1350);
  g.addColorStop(0, "#070b12");
  g.addColorStop(1, "#132036");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1080, 1350);

  ctx.strokeStyle = "#10b981";
  ctx.lineWidth = 10;
  ctx.strokeRect(46, 46, 988, 1258);

  ctx.fillStyle = "#fbbf24";
  ctx.font = "bold 34px sans-serif";
  ctx.fillText(`${catName.toUpperCase()}  •  #${num}`, 92, 135);

  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 46px sans-serif";
  const words = (title ? `${title}: ${text}` : text).split(" ");
  let line = "";
  let y = 250;
  for (let i = 0; i < words.length; i++) {
    const test = line + words[i] + " ";
    if (ctx.measureText(test).width > 890 && i > 0) {
      ctx.fillText(line, 92, y);
      line = words[i] + " ";
      y += 66;
    } else line = test;
  }
  ctx.fillText(line, 92, y);

  ctx.fillStyle = "#10b981";
  ctx.font = "bold 30px sans-serif";
  ctx.fillText("NEW GLOBAL FACTS ERA", 92, 1245);

  const dataUrl = canvas.toDataURL("image/png");
  const Filesystem = window.Capacitor?.Plugins?.Filesystem;
  const Share = window.Capacitor?.Plugins?.Share;

  if (Filesystem && Share) {
    try {
      const base64Data = dataUrl.split(",")[1];
      const fileName = `NewGlobalFactsEra_${num}_${Date.now()}.png`;
      const saved = await Filesystem.writeFile({
        path: fileName,
        data: base64Data,
        directory: "CACHE"
      });
      await Share.share({
        title: `New Global Facts Era #${num}`,
        url: saved.uri,
        dialogTitle: "Save or Share HD Fact Card"
      });
      return;
    } catch (e) {
      console.warn("Native share fallback:", e);
    }
  }

  const a = document.createElement("a");
  a.download = `NewGlobalFactsEra_${num}.png`;
  a.href = dataUrl;
  a.click();
}

document.querySelectorAll(".dock-btn").forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll(".dock-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".tab-view").forEach((v) => v.classList.add("hidden"));
    document.getElementById(`tab-${btn.dataset.tab}`).classList.remove("hidden");
    window.scrollTo(0, 0);
  };
});

document.getElementById("notifBtn").onclick = () => setupDailyNotifications(true);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") triggerAppOpenAd();
});

window.addEventListener("DOMContentLoaded", () => {
  initAllAds();
  bootstrapData();
});
