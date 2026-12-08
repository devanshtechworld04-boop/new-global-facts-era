const FREE_CAT_LIMIT = 10; // మొదటి 10 facts మాత్రమే FREE
const UNLOCK_STEP = 1;     // 1 Rewarded Ad = 1 Fact Unlock
const PAGE_SIZE = 25;

// LIVE PRODUCTION ADMOB UNIT IDs (New Global Facts Era)
const IS_TESTING_MODE = false;
const AD_IDS = {
  appOpen: "ca-app-pub-1635608292099840/6146508775",
  banner: "ca-app-pub-1635608292099840/2854451826",
  mrecBanner: "ca-app-pub-1635608292099840/2854451826",
  interstitial: "ca-app-pub-1635608292099840/6338080468",
  rewarded: "ca-app-pub-1635608292099840/6055330230",
  rewardedInterstitial: "ca-app-pub-1635608292099840/7467329307"
};

let manifest = { totalFacts: 0, chunkSize: 2500, categories: [] };
let dailyPool = [];
let chunkCache = {};
let activeCat = null;
let activePage = 1;
let freeRandomLeft = 3;
let currentRandomFact = null;
let currentScratchFact = null;
let pendingRewardCallback = null;
let lastAppOpenTime = 0;
let lastInterstitialTime = 0;
let interstitialReady = false;
let rewardedVideoReady = false;
let rewardedInterstitialReady = false;

const todayKey = new Date().toISOString().slice(0, 10);

// ===== 0. BUILT-IN SOUND EFFECTS & AMBIENT MUSIC ENGINE =====
const SoundFX = {
  ctx: null,
  enabled: localStorage.getItem("ngfe_sound") !== "off",
  bgmTimer: null,
  bgmPausedForAd: false,
  noteIndex: 0,

  ensureCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  },

  tone(freq, type, duration, vol = 0.08, delay = 0) {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    try {
      const t = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.exponentialRampToValueAtTime(vol, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + duration + 0.03);
    } catch (_) {}
  },

  playTap() {
    this.tone(540, "sine", 0.07, 0.06);
  },

  playTick() {
    this.tone(820, "triangle", 0.04, 0.05);
  },

  playScratch() {
    this.tone(320 + Math.random() * 180, "sine", 0.03, 0.03);
  },

  playUnlock() {
    this.tone(523.25, "sine", 0.18, 0.09, 0);
    this.tone(659.25, "sine", 0.18, 0.09, 0.09);
    this.tone(783.99, "sine", 0.28, 0.1, 0.18);
  },

  startBgm() {
    if (!this.enabled || this.bgmTimer) return;
    const scale = [261.63, 329.63, 392.0, 493.88, 392.0, 329.63, 293.66, 392.0];
    this.bgmTimer = setInterval(() => {
      if (!this.enabled || this.bgmPausedForAd || document.hidden) return;
      const freq = scale[this.noteIndex % scale.length];
      this.noteIndex++;
      this.tone(freq, "sine", 1.4, 0.022, 0);
    }, 1500);
  },

  stopBgm() {
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  },

  toggle() {
    this.enabled = !this.enabled;
    localStorage.setItem("ngfe_sound", this.enabled ? "on" : "off");
    const btn = document.getElementById("soundBtn");
    if (btn) btn.textContent = this.enabled ? "🔊" : "🔇";
    if (this.enabled) {
      this.ensureCtx();
      this.playUnlock();
      this.startBgm();
    } else {
      this.stopBgm();
    }
  }
};

// ===== 1. MANDATORY DATA-ON VERIFICATION =====
async function verifyInternetConnection() {
  const overlay = document.getElementById("offlineOverlay");
  if (!navigator.onLine) {
    overlay.classList.remove("hidden");
    return false;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    await fetch("https://clients3.google.com/generate_204", {
      mode: "no-cors",
      cache: "no-store",
      signal: controller.signal
    });
    clearTimeout(timer);
    overlay.classList.add("hidden");
    return true;
  } catch (_) {
    overlay.classList.remove("hidden");
    return false;
  }
}

window.addEventListener("online", verifyInternetConnection);
window.addEventListener("offline", verifyInternetConnection);
setInterval(verifyInternetConnection, 10000);
document.getElementById("retryNetBtn").onclick = async () => {
  SoundFX.playTap();
  const ok = await verifyInternetConnection();
  if (ok) initAllAds();
};

// ===== 2. BONUS KEYS & UNLOCK STORAGE =====
function getBonusKeys() { return parseInt(localStorage.getItem("ngfe_bonus_keys") || "0", 10); }
function addBonusKeys(n) {
  const updated = Math.max(0, getBonusKeys() + n);
  localStorage.setItem("ngfe_bonus_keys", String(updated));
  document.getElementById("bonusKeysCount").textContent = updated;
}
function getCatUnlocked(catId) {
  return Math.max(FREE_CAT_LIMIT, parseInt(localStorage.getItem(`ngfe_cat_${catId}`) || "0", 10));
}
function setCatUnlocked(catId, val) {
  if (val > getCatUnlocked(catId)) localStorage.setItem(`ngfe_cat_${catId}`, String(val));
}

// ===== 3. LIVE ADMOB ENGINE + WATERFALL FALLBACK =====
function getAdMob() { return window.Capacitor?.Plugins?.AdMob || null; }

async function initAllAds() {
  if (!(await verifyInternetConnection())) return;
  const AdMob = getAdMob();
  if (!AdMob) return;
  try {
    await AdMob.initialize({ initializeForTesting: IS_TESTING_MODE });
    await showBottomAdaptiveBanner();
    preloadNextInterstitial();
    preloadRewardedVideo();
    preloadRewardedInterstitial();
    setTimeout(() => triggerAppOpenAd(), 1200);
  } catch (e) {
    console.warn("AdMob init:", e);
  }
}

async function showBottomAdaptiveBanner() {
  const AdMob = getAdMob();
  if (!AdMob) return;
  try {
    await AdMob.removeBanner().catch(() => {});
    await AdMob.showBanner({
      adId: AD_IDS.banner,
      adSize: "ADAPTIVE_BANNER",
      position: "BOTTOM_CENTER",
      margin: 0,
      isTesting: IS_TESTING_MODE
    });
  } catch (_) {}
}

async function showModalMrecBanner() {
  const AdMob = getAdMob();
  if (!AdMob) return;
  try {
    await AdMob.removeBanner().catch(() => {});
    await AdMob.showBanner({
      adId: AD_IDS.mrecBanner,
      adSize: "MEDIUM_RECTANGLE",
      position: "TOP_CENTER",
      margin: 8,
      isTesting: IS_TESTING_MODE
    });
  } catch (_) {}
}

async function preloadNextInterstitial() {
  const AdMob = getAdMob();
  if (!AdMob) return;
  try {
    await AdMob.prepareInterstitial({ adId: AD_IDS.interstitial, isTesting: IS_TESTING_MODE });
    interstitialReady = true;
  } catch (_) {
    interstitialReady = false;
  }
}

async function preloadRewardedVideo() {
  const AdMob = getAdMob();
  if (!AdMob) return;
  try {
    await AdMob.prepareRewardVideoAd({ adId: AD_IDS.rewarded, isTesting: IS_TESTING_MODE });
    rewardedVideoReady = true;
  } catch (_) {
    rewardedVideoReady = false;
  }
}

async function preloadRewardedInterstitial() {
  const AdMob = getAdMob();
  if (!AdMob) return;
  try {
    await AdMob.prepareRewardInterstitialAd({ adId: AD_IDS.rewardedInterstitial, isTesting: IS_TESTING_MODE });
    rewardedInterstitialReady = true;
  } catch (_) {
    rewardedInterstitialReady = false;
  }
}

async function triggerAppOpenAd() {
  const AdMob = getAdMob();
  if (!AdMob) return;
  const now = Date.now();
  if (now - lastAppOpenTime < 35000) return;
  lastAppOpenTime = now;
  try {
    await AdMob.loadAppOpen({ adId: AD_IDS.appOpen });
    const status = await AdMob.isAppOpenLoaded();
    if (status?.value) {
      SoundFX.bgmPausedForAd = true;
      await AdMob.showAppOpen();
      SoundFX.bgmPausedForAd = false;
    }
  } catch (_) {
    SoundFX.bgmPausedForAd = false;
  }
}

async function triggerPolicySafeInterstitial(force = false) {
  if (!(await verifyInternetConnection())) return;
  const AdMob = getAdMob();
  if (!AdMob) return;
  const now = Date.now();
  if (!force && now - lastInterstitialTime < 22000) return;
  lastInterstitialTime = now;
  try {
    if (!interstitialReady) {
      await AdMob.prepareInterstitial({ adId: AD_IDS.interstitial, isTesting: IS_TESTING_MODE });
    }
    interstitialReady = false;
    SoundFX.bgmPausedForAd = true;
    await AdMob.showInterstitial();
    SoundFX.bgmPausedForAd = false;
    setTimeout(preloadNextInterstitial, 1000);
  } catch (_) {
    SoundFX.bgmPausedForAd = false;
    preloadNextInterstitial();
  }
}

function triggerRewardedInterstitialAd() {
  return new Promise(async (resolve) => {
    if (!(await verifyInternetConnection())) { resolve(false); return; }
    const AdMob = getAdMob();
    if (!AdMob) { resolve(false); return; }
    let rewarded = false;
    let done = false;
    const handles = [];
    const finish = async (ok) => {
      if (done) return;
      done = true;
      SoundFX.bgmPausedForAd = false;
      for (const h of handles) { try { await h.remove(); } catch (_) {} }
      setTimeout(preloadRewardedInterstitial, 1000);
      resolve(ok);
    };
    try {
      handles.push(await AdMob.addListener("onRewardInterstitialAdReward", () => { rewarded = true; }));
      handles.push(await AdMob.addListener("onRewardInterstitialAdDismissed", () => finish(rewarded)));
      handles.push(await AdMob.addListener("onRewardInterstitialAdFailedToLoad", () => finish(false)));
      if (!rewardedInterstitialReady) {
        await AdMob.prepareRewardInterstitialAd({ adId: AD_IDS.rewardedInterstitial, isTesting: IS_TESTING_MODE });
      }
      rewardedInterstitialReady = false;
      SoundFX.bgmPausedForAd = true;
      await AdMob.showRewardInterstitialAd();
    } catch (_) {
      await finish(false);
    }
  });
}

// Primary Rewarded Video + Automatic Rewarded Interstitial Waterfall Fallback
function triggerStrictRewardedAd(onStatus) {
  return new Promise(async (resolve) => {
    if (!(await verifyInternetConnection())) {
      onStatus("Turn ON Mobile Data / Wi-Fi first.");
      resolve(false);
      return;
    }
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
      SoundFX.bgmPausedForAd = false;
      for (const h of handles) { try { await h.remove(); } catch (_) {} }
      setTimeout(preloadRewardedVideo, 1200);
      resolve(ok);
    };

    try {
      onStatus("Loading Rewarded Ad...");
      handles.push(await AdMob.addListener("onRewardedVideoAdReward", () => { earned = true; }));
      handles.push(await AdMob.addListener("onRewardedVideoAdDismissed", () => {
        if (earned) finish(true);
        else { onStatus("Ad closed early! Watch full video to unlock."); finish(false); }
      }));
      handles.push(await AdMob.addListener("onRewardedVideoAdFailedToLoad", async () => {
        onStatus("Trying backup Rewarded Ad...");
        const fallbackOk = await triggerRewardedInterstitialAd();
        if (fallbackOk) finish(true);
        else {
          onStatus("Ad inventory warming up (new AdMob ID). Try again shortly.");
          finish(false);
        }
      }));
      handles.push(await AdMob.addListener("onRewardedVideoAdFailedToShow", () => {
        onStatus("Unable to display ad right now. Retry."); finish(false);
      }));

      if (!rewardedVideoReady) {
        await AdMob.prepareRewardVideoAd({ adId: AD_IDS.rewarded, isTesting: IS_TESTING_MODE });
      }
      rewardedVideoReady = false;
      SoundFX.bgmPausedForAd = true;
      onStatus("Playing video ad...");
      await AdMob.showRewardVideoAd();
    } catch (err) {
      // Fallback to Rewarded Interstitial if primary Rewarded Video throws No Fill
      onStatus("Loading backup Rewarded Ad...");
      const fallbackOk = await triggerRewardedInterstitialAd();
      if (fallbackOk) {
        await finish(true);
      } else {
        const reason = err?.message ? ` (${err.message})` : "";
        onStatus(`Ad not filled yet by AdMob${reason}. Try again in a moment.`);
        await finish(false);
      }
    }
  });
}

// ===== 4. AUTOMATIC 6:00 AM DAILY 10-FACTS NOTIFICATION =====
async function setupMorning6AMNotifications(testImmediate = false) {
  const LocalNotifications = window.Capacitor?.Plugins?.LocalNotifications;
  if (!LocalNotifications) {
    if (testImmediate) alert("6:00 AM Notifications work inside the installed Android APK!");
    return;
  }
  try {
    const perm = await LocalNotifications.requestPermissions();
    if (perm.display !== "granted") return;

    await LocalNotifications.createChannel({
      id: "morning_6am_10facts",
      name: "6:00 AM Daily 10 Facts",
      description: "Automatic 10 global facts every morning at 6:00 AM",
      importance: 4
    });

    const pending = await LocalNotifications.getPending();
    if (pending?.notifications?.length) {
      await LocalNotifications.cancel({ notifications: pending.notifications });
    }

    const buildTenFactsDigest = (seedOffset) => {
      const lines = [];
      for (let i = 0; i < 10; i++) {
        const item = dailyPool[(seedOffset * 10 + i) % Math.max(1, dailyPool.length)];
        const text = item ? item.f : "Stay curious and learn something new every morning!";
        lines.push(`${i + 1}. ${text}`);
      }
      return lines.join("\n");
    };

    const scheduleList = [];
    if (testImmediate) {
      scheduleList.push({
        id: 600,
        title: "☀️ 6:00 AM Morning 10 Facts — New Global Facts Era",
        body: "Swipe down to read today's 10 verified facts!",
        largeBody: buildTenFactsDigest(0),
        summaryText: "10 Daily Facts",
        channelId: "morning_6am_10facts",
        schedule: { at: new Date(Date.now() + 4000) }
      });
    }

    for (let d = 1; d <= 25; d++) {
      const sixAm = new Date();
      sixAm.setDate(sixAm.getDate() + d);
      sixAm.setHours(6, 0, 0, 0);

      scheduleList.push({
        id: 6000 + d,
        title: "☀️ Good Morning! Today's 10 New Facts",
        body: "Pull down to read all 10 facts or tap to open New Global Facts Era!",
        largeBody: buildTenFactsDigest(d),
        summaryText: "6:00 AM 10-Facts Digest",
        channelId: "morning_6am_10facts",
        schedule: { at: sixAm, allowWhileIdle: true }
      });
    }

    await LocalNotifications.schedule({ notifications: scheduleList });
    if (testImmediate) alert("✅ 6:00 AM Daily 10-Facts Notification scheduled! Test arriving in 4 seconds.");
  } catch (err) {
    console.warn("Notification error:", err);
  }
                        }
// ===== 5. ZERO-SERVER REFERRAL & INVITE UNLOCK SYSTEM =====
function initReferralSystem() {
  let myCode = localStorage.getItem("ngfe_my_ref_code");
  if (!myCode) {
    myCode = "NGFE-" + Math.floor(1000 + Math.random() * 9000);
    localStorage.setItem("ngfe_my_ref_code", myCode);
  }
  document.getElementById("myRefCode").textContent = myCode;

  let ackKey = localStorage.getItem("ngfe_my_ack_key");
  if (!ackKey) {
    const num = Math.floor(10000 + Math.random() * 89999);
    const check = (num % 9) + 1;
    ackKey = `K${num}${check}`;
    localStorage.setItem("ngfe_my_ack_key", ackKey);
  }
  document.getElementById("myAckKey").textContent = ackKey;

  const invitedCount = parseInt(localStorage.getItem("ngfe_invited_count") || "0", 10);
  document.getElementById("refUnlockStats").textContent = `Friends Invited: ${invitedCount} (+${invitedCount * 10} Free Keys Earned)`;

  document.getElementById("shareInviteBtn").onclick = async () => {
    SoundFX.playTap();
    const playUrl = `https://play.google.com/store/apps/details?id=com.devansh.newglobalfactsera&referrer=utm_source%3Dinvite%26utm_content%3D${myCode}`;
    const msg = `🌍 Discover 10 Lakh+ Mind-Blowing Verified Facts on *New Global Facts Era*!\n\nUse my Invite Code: *${myCode}* to get 5 FREE Bonus Facts!\nDownload now: ${playUrl}`;

    const Share = window.Capacitor?.Plugins?.Share;
    if (Share) {
      await Share.share({
        title: "New Global Facts Era",
        text: msg,
        dialogTitle: "Invite Friends & Unlock Free Facts"
      }).catch(() => {});
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(msg);
      alert("Invite link copied! Share it with friends.");
    }
  };

  document.getElementById("copyAckKeyBtn").onclick = async () => {
    SoundFX.playUnlock();
    if (navigator.clipboard) await navigator.clipboard.writeText(ackKey).catch(() => {});
    if (!localStorage.getItem("ngfe_welcome_claimed")) {
      localStorage.setItem("ngfe_welcome_claimed", "1");
      addBonusKeys(5);
      alert(`✅ Key ${ackKey} copied! +5 Welcome Fact Keys added to your account!`);
    } else {
      alert(`✅ Key ${ackKey} copied! Send it to your friend on WhatsApp.`);
    }
  };

  document.getElementById("redeemFriendKeyBtn").onclick = () => {
    SoundFX.playTap();
    const input = document.getElementById("friendKeyInput").value.trim().toUpperCase();
    if (!/^K\d{6}$/.test(input)) {
      alert("Enter a valid 6-digit Friend Unlock Key (e.g. K482915).");
      return;
    }
    const base = parseInt(input.slice(1, 6), 10);
    const expectedCheck = (base % 9) + 1;
    if (parseInt(input[6], 10) !== expectedCheck || input === ackKey) {
      alert("Invalid or own device key. Ask your friend for their Unlock Key!");
      return;
    }
    const usedKeys = JSON.parse(localStorage.getItem("ngfe_redeemed_keys") || "[]");
    if (usedKeys.includes(input)) {
      alert("This friend's Unlock Key has already been used!");
      return;
    }
    usedKeys.push(input);
    localStorage.setItem("ngfe_redeemed_keys", JSON.stringify(usedKeys));
    const newCount = parseInt(localStorage.getItem("ngfe_invited_count") || "0", 10) + 1;
    localStorage.setItem("ngfe_invited_count", String(newCount));
    document.getElementById("refUnlockStats").textContent = `Friends Invited: ${newCount} (+${newCount * 10} Free Keys Earned)`;
    document.getElementById("friendKeyInput").value = "";
    addBonusKeys(10);
    SoundFX.playUnlock();
    alert("🎉 Verified! +10 Free Fact Keys unlocked!");
  };
}

// ===== 6. BOOTSTRAP DATA =====
async function bootstrapData() {
  const sBtn = document.getElementById("soundBtn");
  if (sBtn) {
    sBtn.textContent = SoundFX.enabled ? "🔊" : "🔇";
    sBtn.onclick = () => SoundFX.toggle();
  }

  document.getElementById("bonusKeysCount").textContent = getBonusKeys();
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
    initReferralSystem();
    setupMorning6AMNotifications(false);
  } catch (_) {
    document.getElementById("totalFactsBadge").textContent = "Ready";
  }
}

// ===== 7. DAILY TAB (1 AD = 1 FACT) =====
function renderDailyTab() {
  if (!dailyPool.length) return;
  const daySeed = Math.floor(Date.now() / 86400000);
  const heroFact = dailyPool[daySeed % dailyPool.length];

  document.getElementById("dailyCatTag").textContent = heroFact.c.toUpperCase();
  document.getElementById("dailyTitle").textContent = heroFact.t || "6:00 AM Global Spotlight";
  document.getElementById("dailyText").textContent = heroFact.f;

  document.getElementById("downloadDailyBtn").onclick = () => {
    SoundFX.playTap();
    openStrictModal("Save Daily Fact Card", "Watch 1 Rewarded Ad to generate & save this HD Card.", () => {
      SoundFX.playUnlock();
      exportFactPng(heroFact.c, daySeed % 9999, heroFact.t, heroFact.f);
    }, false);
  };

  document.getElementById("claimDailyBtn").onclick = async () => {
    SoundFX.playTap();
    const claimedKey = `ngfe_daily_claimed_${todayKey}`;
    if (localStorage.getItem(claimedKey)) {
      alert("Already claimed today's streak key!");
      return;
    }
    const ok = await triggerRewardedInterstitialAd();
    if (ok) {
      localStorage.setItem(claimedKey, "1");
      addBonusKeys(1);
      SoundFX.playUnlock();
      alert("🔥 +1 Free Fact Key added!");
    } else {
      alert("Ad not filled yet or closed early. Try again shortly.");
    }
  };

  const list = document.getElementById("dailyList");
  list.innerHTML = "";
  const unlockedDaily = JSON.parse(localStorage.getItem(`ngfe_daily_unlocked_${todayKey}`) || "[1,2]");

  for (let i = 1; i <= 10; i++) {
    const item = dailyPool[(daySeed * 10 + i) % dailyPool.length];
    const unlocked = unlockedDaily.includes(i);
    const card = document.createElement("div");
    card.className = `fact-card ${unlocked ? "" : "locked"}`;
    if (unlocked) {
      card.innerHTML = `
        <div class="fact-top">
          <span class="fact-idx">MORNING FACT #${i} • ${item.c}</span>
          <span class="pill-free">UNLOCKED</span>
        </div>
        <div class="fact-text">${item.f}</div>
        <div class="card-footer"><button class="mini-dl">⬇ HD Card (Ad)</button></div>
      `;
      card.querySelector(".mini-dl").onclick = () => {
        SoundFX.playTap();
        openStrictModal("Save Fact Card", "Watch 1 Rewarded Ad to save HD PNG.", () => {
          SoundFX.playUnlock();
          exportFactPng(item.c, i, item.t, item.f);
        }, false);
      };
    } else {
      card.innerHTML = `
        <div class="fact-top">
          <span class="fact-idx">MORNING FACT #${i}</span>
          <span class="pill-lock">🔒 LOCKED</span>
        </div>
        <div class="locked-placeholder">Watch 1 Rewarded Video Ad to unlock Morning Fact #${i}.</div>
        <button class="btn-gold full-btn">▶ Watch 1 Ad to Unlock Fact #${i}</button>
      `;
      card.querySelector("button").onclick = () => {
        SoundFX.playTap();
        openStrictModal(`Unlock Morning Fact #${i}`, "Watch 1 Rewarded Video Ad to unlock this 1 fact.", () => {
          SoundFX.playUnlock();
          unlockedDaily.push(i);
          localStorage.setItem(`ngfe_daily_unlocked_${todayKey}`, JSON.stringify(unlockedDaily));
          renderDailyTab();
        }, true);
      };
    }
    list.appendChild(card);
  }
}

// ===== 8. CATEGORIES TAB (FIRST 10 FREE, THEN 1 AD = 1 FACT) =====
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
          <div class="muted">First 10 Free</div>
        </div>
      `;
      tile.onclick = async () => {
        SoundFX.playTap();
        if (!(await verifyInternetConnection())) return;
        await triggerPolicySafeInterstitial(true);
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
  document.getElementById("activeCatStats").textContent = `${cat.count.toLocaleString()} facts • First 10 Free • 1 Ad = 1 Fact`;

  const totalPages = Math.ceil(cat.count / PAGE_SIZE);
  const sel = document.getElementById("pageSelect");
  sel.innerHTML = "";
  for (let p = 1; p <= totalPages; p++) {
    const o = document.createElement("option");
    o.value = p;
    o.textContent = `${p} / ${totalPages}`;
    sel.appendChild(o);
  }
  sel.onchange = async (e) => {
    SoundFX.playTap();
    activePage = parseInt(e.target.value, 10);
    await triggerPolicySafeInterstitial(false);
    renderCategoryPage();
  };
  await renderCategoryPage();
}

async function renderCategoryPage() {
  if (!(await verifyInternetConnection())) return;
  const list = document.getElementById("catFactsList");
  list.innerHTML = `<div class="muted">Loading facts...</div>`;
  const start = (activePage - 1) * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, activeCat.count);
  const unlockedMax = getCatUnlocked(activeCat.id);

  list.innerHTML = "";
  for (let i = start; i < end; i++) {
    const num = i + 1;
    const unlocked = num <= unlockedMax;
    const card = document.createElement("div");
    card.className = `fact-card ${unlocked ? "" : "locked"}`;

    if (unlocked) {
      const item = await fetchChunkFact(activeCat, i);
      if (!item) continue;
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
        SoundFX.playTap();
        openStrictModal("Save HD Fact Card", "Watch 1 Rewarded Ad to save this HD PNG card.", () => {
          SoundFX.playUnlock();
          exportFactPng(activeCat.name, num, item.t, item.f);
        }, false);
      };
    } else {
      const isNextInLine = num === unlockedMax + 1;
      card.innerHTML = `
        <div class="fact-top">
          <span class="fact-idx">FACT #${num.toLocaleString()}</span>
          <span class="pill-lock">🔒 LOCKED</span>
        </div>
        <div class="locked-placeholder">Locked fact. Watch 1 Rewarded Video Ad to unlock 1 fact.</div>
        <button class="btn-gold full-btn">▶ ${isNextInLine ? `Watch 1 Ad to Unlock Fact #${num}` : `Unlock Fact #${unlockedMax + 1} First (1 Ad)`}</button>
      `;
      card.querySelector("button").onclick = () => {
        SoundFX.playTap();
        const targetNum = unlockedMax + 1;
        openStrictModal(
          `Unlock Fact #${targetNum}`,
          `Watch 1 Rewarded Video Ad to unlock 1 fact (#${targetNum}).`,
          () => {
            SoundFX.playUnlock();
            setCatUnlocked(activeCat.id, targetNum);
            renderCategoryPage();
          },
          true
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

document.getElementById("backToCatsBtn").onclick = async () => {
  SoundFX.playTap();
  await triggerPolicySafeInterstitial(false);
  document.getElementById("catReaderView").classList.add("hidden");
  document.getElementById("catDirectoryView").classList.remove("hidden");
};
document.getElementById("prevPageBtn").onclick = async () => {
  SoundFX.playTap();
  if (activePage > 1) { activePage--; await triggerPolicySafeInterstitial(false); renderCategoryPage(); window.scrollTo(0, 0); }
};
document.getElementById("nextPageBtn").onclick = async () => {
  SoundFX.playTap();
  if (activePage < Math.ceil(activeCat.count / PAGE_SIZE)) { activePage++; await triggerPolicySafeInterstitial(false); renderCategoryPage(); window.scrollTo(0, 0); }
};

// ===== 9. RANDOM, SPIN, SCRATCH & STRICT MODAL =====
function pickRandomFact(isUserTap = true) {
  if (!dailyPool.length) return;
  if (isUserTap) {
    SoundFX.playTap();
    if (freeRandomLeft <= 0) {
      openStrictModal("Unlock Next Random Fact", "Watch 1 Rewarded Ad to reveal the next random fact.", () => {
        SoundFX.playUnlock();
        showRandomCard();
      }, true);
      return;
    }
    freeRandomLeft--;
    document.getElementById("shuffleCounter").textContent = `Free Left: ${freeRandomLeft}`;
    document.getElementById("shuffleFactBtn").textContent = freeRandomLeft > 0 ? "🎲 Next Fact" : "▶ Watch Ad for Next Fact";
  }
  showRandomCard();
}

function showRandomCard() {
  currentRandomFact = dailyPool[Math.floor(Math.random() * dailyPool.length)];
  document.getElementById("randomCatBadge").textContent = currentRandomFact.c.toUpperCase();
  document.getElementById("randomTitle").textContent = currentRandomFact.t || "Did You Know?";
  document.getElementById("randomBody").textContent = currentRandomFact.f;
}

document.getElementById("shuffleFactBtn").onclick = () => pickRandomFact(true);
document.getElementById("downloadRandomBtn").onclick = () => {
  SoundFX.playTap();
  if (!currentRandomFact) return;
  openStrictModal("Save Random Fact Card", "Watch 1 Rewarded Ad to save HD PNG.", () => {
    SoundFX.playUnlock();
    exportFactPng(currentRandomFact.c, 101, currentRandomFact.t, currentRandomFact.f);
  }, false);
};

const WHEEL_PRIZES = ["+1 Fact Key", "Rare Fact", "+2 Fact Keys", "Golden Fact", "+1 Fact Key", "Mega Fact"];
const WHEEL_COLORS = ["#10b981", "#1e293b", "#f59e0b", "#0f172a", "#059669", "#d97706"];
let wheelAngle = 0;
let isSpinning = false;
let lastTickSector = -1;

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
    txt.textContent = "Free daily spin used. Watch Ad for more spins!";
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
    const sector = Math.floor((wheelAngle % (2 * Math.PI)) / (Math.PI / 3));
    if (sector !== lastTickSector) {
      lastTickSector = sector;
      SoundFX.playTick();
    }
    drawWheel();
    if (p < 1) requestAnimationFrame(frame);
    else {
      isSpinning = false;
      SoundFX.playUnlock();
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
  SoundFX.playTap();
  if (hasFreeSpinToday()) {
    localStorage.setItem(`ngfe_free_spin_${todayKey}`, "1");
    updateSpinBtn();
    runWheelAnimation();
  } else {
    openStrictModal("Unlock Bonus Spin", "Watch 1 Rewarded Ad to spin the Lucky Wheel!", () => runWheelAnimation(), false);
  }
};

document.getElementById("claimSpinRewardBtn").onclick = async () => {
  SoundFX.playTap();
  const ok = await triggerRewardedInterstitialAd();
  if (ok) {
    addBonusKeys(1);
    SoundFX.playUnlock();
    document.getElementById("spinResultCard").classList.add("hidden");
    alert("🎉 +1 Free Fact Key claimed!");
  } else {
    alert("Ad not filled yet or closed early. Try again shortly.");
  }
};

function initScratchCard() { loadNewScratchFact(); }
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
  let lastScratchSound = 0;
  const scratchAt = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 340;
    const y = ((clientY - rect.top) / rect.height) * 220;
    ctx.globalCompositeOperation = "destination-out";
    ctx.beginPath();
    ctx.arc(x, y, 26, 0, Math.PI * 2);
    ctx.fill();

    const now = Date.now();
    if (now - lastScratchSound > 90) {
      lastScratchSound = now;
      SoundFX.playScratch();
    }

    if (!revealedOnce) {
      revealedOnce = true;
      SoundFX.playUnlock();
      setTimeout(() => triggerPolicySafeInterstitial(true), 2200);
    }
  };

  canvas.onmousemove = (e) => { if (e.buttons === 1) scratchAt(e.clientX, e.clientY); };
  canvas.ontouchmove = (e) => { e.preventDefault(); scratchAt(e.touches[0].clientX, e.touches[0].clientY); };
}

document.getElementById("nextScratchBtn").onclick = () => {
  SoundFX.playTap();
  openStrictModal("New Scratch Card", "Watch 1 Rewarded Ad for a fresh Mystery Scratch Card.", () => {
    SoundFX.playUnlock();
    loadNewScratchFact();
  }, false);
};

document.getElementById("downloadScratchBtn").onclick = () => {
  SoundFX.playTap();
  if (!currentScratchFact) return;
  openStrictModal("Save Mystery Fact Card", "Watch 1 Rewarded Ad to save HD PNG.", () => {
    SoundFX.playUnlock();
    exportFactPng(currentScratchFact.c, 777, "", currentScratchFact.f);
  }, false);
};

function openStrictModal(title, desc, onRewardSuccess, allowBonusKey = false) {
  pendingRewardCallback = onRewardSuccess;
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalDesc").textContent = desc;
  document.getElementById("adStatusMsg").textContent = "";
  document.getElementById("confirmWatchAdBtn").disabled = false;

  const keyBtn = document.getElementById("useBonusKeyBtn");
  if (allowBonusKey && getBonusKeys() > 0) {
    keyBtn.classList.remove("hidden");
    keyBtn.textContent = `🎟️ Use 1 Referral/Bonus Key (${getBonusKeys()} left)`;
    keyBtn.onclick = () => {
      addBonusKeys(-1);
      const cb = pendingRewardCallback;
      closeStrictModal();
      if (cb) cb();
    };
  } else {
    keyBtn.classList.add("hidden");
  }

  document.getElementById("adModal").classList.remove("hidden");
  showModalMrecBanner();
}

function closeStrictModal() {
  document.getElementById("adModal").classList.add("hidden");
  pendingRewardCallback = null;
  showBottomAdaptiveBanner();
}

document.getElementById("cancelModalBtn").onclick = () => {
  SoundFX.playTap();
  closeStrictModal();
};

document.getElementById("confirmWatchAdBtn").onclick = async () => {
  SoundFX.playTap();
  const btn = document.getElementById("confirmWatchAdBtn");
  const status = document.getElementById("adStatusMsg");
  btn.disabled = true;
  const ok = await triggerStrictRewardedAd((msg) => { status.textContent = msg; });
  btn.disabled = false;
  if (ok && pendingRewardCallback) {
    const cb = pendingRewardCallback;
    closeStrictModal();
    cb();
  }
};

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
      const saved = await Filesystem.writeFile({ path: fileName, data: base64Data, directory: "CACHE" });
      await Share.share({ title: `New Global Facts Era #${num}`, url: saved.uri, dialogTitle: "Save or Share HD Fact Card" });
      return;
    } catch (_) {}
  }

  const a = document.createElement("a");
  a.download = `NewGlobalFactsEra_${num}.png`;
  a.href = dataUrl;
  a.click();
}

document.querySelectorAll(".dock-btn").forEach((btn) => {
  btn.onclick = async () => {
    SoundFX.playTap();
    if (!(await verifyInternetConnection())) return;
    document.querySelectorAll(".dock-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".tab-view").forEach((v) => v.classList.add("hidden"));
    document.getElementById(`tab-${btn.dataset.tab}`).classList.remove("hidden");
    window.scrollTo(0, 0);
    await triggerPolicySafeInterstitial(false);
  };
});

document.getElementById("notifBtn").onclick = () => {
  SoundFX.playTap();
  setupMorning6AMNotifications(true);
};

// Start subtle background music on first user interaction
document.addEventListener("pointerdown", () => {
  if (SoundFX.enabled) SoundFX.startBgm();
}, { once: true });

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    verifyInternetConnection();
    triggerAppOpenAd();
  }
});

window.addEventListener("DOMContentLoaded", async () => {
  await verifyInternetConnection();
  initAllAds();
  bootstrapData();
});
 
