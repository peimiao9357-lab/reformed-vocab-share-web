const data = window.VOCAB_DATA;
const items = data.items;
const todayKey = () => new Date().toISOString().slice(0, 10);
const dayMs = 24 * 60 * 60 * 1000;
const storageKey = "reformed-vocab-state-v1";

const intervalSets = {
  classic: [1, 2, 4, 7, 15, 30],
  gentle: [1, 3, 7, 14, 30, 60],
  intense: [0, 1, 2, 4, 7, 15],
};

const defaultState = {
  settings: { dailyGoal: 10, intervalPreset: "classic", autoSpeak: true, speechStyle: "clear" },
  progress: {},
  daily: {},
};

let state = loadState();
let sessionQueue = [];
let currentIndex = 0;
let showingAnswer = false;
let activeAudio = null;

const $ = (id) => document.getElementById(id);

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) || "{}");
    return {
      ...defaultState,
      ...saved,
      settings: { ...defaultState.settings, ...(saved.settings || {}) },
    };
  } catch {
    return structuredClone(defaultState);
  }
}

function saveState() {
  localStorage.setItem(storageKey, JSON.stringify(state));
}

function dateAdd(days) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setTime(date.getTime() + days * dayMs);
  return date.toISOString().slice(0, 10);
}

function isDue(record) {
  return record?.due && record.due <= todayKey() && !record.done;
}

function buildQueue() {
  const today = todayKey();
  if (!state.daily[today]) {
    const learned = new Set(Object.keys(state.progress));
    const preferred = items.filter((item) => item.priority === "A" || item.phase);
    const rest = items.filter((item) => !preferred.includes(item));
    const pool = [...preferred, ...rest].filter((item) => !learned.has(item.id));
    state.daily[today] = pool.slice(0, state.settings.dailyGoal).map((item) => item.id);
    saveState();
  }

  const due = items.filter((item) => isDue(state.progress[item.id])).map((item) => item.id);
  sessionQueue = [...new Set([...due, ...state.daily[today]])]
    .map((id) => items.find((item) => item.id === id))
    .filter(Boolean);
  currentIndex = Math.min(currentIndex, Math.max(sessionQueue.length - 1, 0));
}

function currentItem() {
  return sessionQueue[currentIndex] || null;
}

function render() {
  buildQueue();
  renderStats();
  renderCard();
  renderLibrary();
  renderPlan();
  renderSettings();
}

function renderStats() {
  const today = state.daily[todayKey()] || [];
  const due = items.filter((item) => isDue(state.progress[item.id])).length;
  const known = Object.values(state.progress).filter((record) => record.level >= 3).length;
  $("newCount").textContent = today.length;
  $("reviewCount").textContent = due;
  $("knownCount").textContent = known;
}

function renderCard() {
  const item = currentItem();
  showingAnswer = false;
  $("answerPanel").classList.add("hidden");

  if (!item) {
    $("cardType").textContent = "完成";
    $("cardProgress").textContent = "0 / 0";
    $("englishText").textContent = "今天完成了";
    $("ipaText").textContent = "";
    $("chineseText").textContent = "可以去词库随手复习，或明天继续。";
    $("noteText").textContent = "";
    $("exampleText").textContent = "";
    return;
  }

  $("cardType").textContent = labelFor(item);
  $("cardProgress").textContent = `${currentIndex + 1} / ${sessionQueue.length}`;
  $("englishText").textContent = item.english;
  $("ipaText").textContent = item.ipa;
  $("chineseText").textContent = item.chinese || item.note || "暂无中文释义";
  $("noteText").textContent = item.note;
  $("exampleText").textContent = item.example;
}

function labelFor(item) {
  if (item.type.includes("phrase")) return "Phrase";
  if (item.type.includes("confusing")) return "易混词";
  return item.category || "Word";
}

function reveal() {
  showingAnswer = true;
  $("answerPanel").classList.remove("hidden");
}

function markKnown() {
  const item = currentItem();
  if (!item) return;
  const record = state.progress[item.id] || { level: 0, seen: 0 };
  const intervals = intervalSets[state.settings.intervalPreset] || intervalSets.classic;
  const nextLevel = Math.min(record.level + 1, intervals.length);
  state.progress[item.id] = {
    level: nextLevel,
    seen: record.seen + 1,
    last: todayKey(),
    due: dateAdd(intervals[Math.max(nextLevel - 1, 0)]),
    done: nextLevel >= intervals.length,
  };
  nextCard();
}

function markAgain() {
  const item = currentItem();
  if (!item) return;
  const record = state.progress[item.id] || { level: 0, seen: 0 };
  state.progress[item.id] = {
    level: Math.max(0, record.level - 1),
    seen: record.seen + 1,
    last: todayKey(),
    due: todayKey(),
    done: false,
  };
  sessionQueue.push(item);
  nextCard();
}

function nextCard() {
  saveState();
  currentIndex += 1;
  if (currentIndex >= sessionQueue.length) currentIndex = 0;
  render();
}

function isPhrase(text) {
  return String(text || "").trim().split(/\s+/).length > 2;
}

function getEnglishVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  const englishVoices = voices.filter((voice) => /^en([-_]|$)/i.test(voice.lang));
  if (!englishVoices.length) return null;

  const preferredNames = [
    "Ava", "Samantha", "Allison", "Susan", "Alex", "Karen",
    "Google US English", "Microsoft Jenny", "Microsoft Aria", "Daniel",
  ];

  return englishVoices
    .map((voice) => ({
      voice,
      score:
        (voice.lang.toLowerCase().startsWith("en-us") ? 30 : 0) +
        (voice.localService ? 12 : 0) +
        preferredNames.reduce((sum, name, index) => (
          sum + (voice.name.toLowerCase().includes(name.toLowerCase()) ? 80 - index : 0)
        ), 0) -
        (/compact|novelty|whisper|bad news|bells|boing|bubbles|cellos|organ|trinoids/i.test(voice.name) ? 100 : 0),
    }))
    .sort((a, b) => b.score - a.score)[0].voice;
}

function speechProfile(text) {
  const phrase = isPhrase(text);
  const style = state.settings.speechStyle || "clear";
  if (style === "slow") return { rate: phrase ? 0.62 : 0.68, pitch: 1.02, repeat: true, pause: 520 };
  if (style === "natural") return { rate: phrase ? 0.82 : 0.88, pitch: 1, repeat: false, pause: 0 };
  return { rate: phrase ? 0.72 : 0.78, pitch: 1.03, repeat: !phrase, pause: 430 };
}

function audioPath(item) {
  return item ? `audio/${encodeURIComponent(item.id)}.mp3` : "";
}

function playAudioFile(item) {
  if (!item) return false;
  if (!activeAudio) activeAudio = new Audio();
  activeAudio.pause();
  activeAudio.currentTime = 0;
  activeAudio.src = audioPath(item);
  activeAudio.play().catch(() => speakWithSystemVoice(item.english));
  return true;
}

function speak(textOrItem) {
  const item = typeof textOrItem === "object" ? textOrItem : items.find((entry) => entry.english === textOrItem);
  if (item && playAudioFile(item)) return;
  speakWithSystemVoice(typeof textOrItem === "object" ? textOrItem?.english : textOrItem);
}

function speakWithSystemVoice(text) {
  if (!("speechSynthesis" in window) || !text) return;
  window.speechSynthesis.cancel();
  const profile = speechProfile(text);
  const voice = getEnglishVoice();
  const spokenText = String(text)
    .replaceAll("/", " ")
    .replace(/\s+with\s+/gi, ", with ")
    .replace(/\s+of\s+/gi, " of ");

  const makeUtterance = (rate) => {
    const utterance = new SpeechSynthesisUtterance(spokenText);
    utterance.lang = voice?.lang || "en-US";
    utterance.voice = voice;
    utterance.rate = rate;
    utterance.pitch = profile.pitch;
    utterance.volume = 1;
    return utterance;
  };

  const first = makeUtterance(profile.rate);
  window.speechSynthesis.speak(first);

  if (profile.repeat) {
    first.onend = () => {
      window.setTimeout(() => {
        window.speechSynthesis.speak(makeUtterance(Math.max(0.55, profile.rate - 0.08)));
      }, profile.pause);
    };
  }
}

async function shareCurrentApp() {
  const shareData = {
    title: "改革宗神学词汇背诵",
    text: "1000个改革宗神学英文词汇和短语，带发音、翻译和复习计划。",
    url: window.location.href,
  };

  if (navigator.share) {
    await navigator.share(shareData).catch(() => {});
    return;
  }
  await copyShareLink();
}

async function copyShareLink() {
  const url = window.location.href;
  try {
    await navigator.clipboard.writeText(url);
    showToast("分享链接已复制");
  } catch {
    window.prompt("复制这个链接分享给别人：", url);
  }
}

function showToast(message) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  document.body.appendChild(toast);
  window.setTimeout(() => toast.remove(), 1800);
}

function renderLibrary() {
  const categorySelect = $("categorySelect");
  if (!categorySelect.dataset.ready) {
    const categories = ["全部", ...new Set(items.map((item) => item.category).filter(Boolean))];
    categorySelect.innerHTML = categories.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join("");
    categorySelect.dataset.ready = "true";
  }

  const query = $("searchInput").value.trim().toLowerCase();
  const category = categorySelect.value;
  const filtered = items.filter((item) => {
    const text = `${item.english} ${item.chinese} ${item.note} ${item.example}`.toLowerCase();
    const matchQuery = !query || text.includes(query);
    const matchCategory = category === "全部" || item.category === category;
    return matchQuery && matchCategory;
  }).sort((a, b) => searchRank(a, query) - searchRank(b, query)).slice(0, 120);

  $("libraryList").innerHTML = filtered.map((item) => `
    <article class="list-item">
      <div>
        <strong>${escapeHtml(item.english)}</strong>
        <small>${escapeHtml(item.ipa)}</small>
        <small>${escapeHtml(item.chinese || item.note)}</small>
      </div>
      <button class="mini-speak" type="button" data-id="${escapeHtml(item.id)}" aria-label="播放 ${escapeHtml(item.english)}">▶</button>
    </article>
  `).join("");
}

function renderPlan() {
  $("planList").innerHTML = data.studyPlan.map((row) => `
    <article class="plan-item">
      <strong>${escapeHtml(row.stage)} · ${escapeHtml(row.focus)}</strong>
      <small>${escapeHtml(row.task)}</small>
      <small>${escapeHtml(row.listeningGoal)}</small>
    </article>
  `).join("");
}

function renderSettings() {
  $("dailyGoal").value = state.settings.dailyGoal;
  $("intervalPreset").value = state.settings.intervalPreset;
  $("autoSpeak").checked = state.settings.autoSpeak;
  $("speechStyle").value = state.settings.speechStyle;
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function searchRank(item, query) {
  if (!query) return 0;
  const english = item.english.toLowerCase();
  if (english === query) return 0;
  if (english.startsWith(query)) return 1;
  if (english.includes(query)) return 2;
  return 3;
}

document.querySelectorAll(".tab").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".tab, .view").forEach((el) => el.classList.remove("active"));
    button.classList.add("active");
    $(`view-${button.dataset.target}`).classList.add("active");
  });
});

$("speakToday").addEventListener("click", () => speak(currentItem()));
$("shareApp").addEventListener("click", shareCurrentApp);
$("wordButton").addEventListener("click", () => {
  if (state.settings.autoSpeak) speak(currentItem());
  reveal();
});
$("showAnswer").addEventListener("click", reveal);
$("knownButton").addEventListener("click", markKnown);
$("againButton").addEventListener("click", markAgain);
$("searchInput").addEventListener("input", renderLibrary);
$("categorySelect").addEventListener("change", renderLibrary);
$("dailyGoal").addEventListener("change", () => {
  state.settings.dailyGoal = Math.max(1, Math.min(50, Number($("dailyGoal").value) || 10));
  delete state.daily[todayKey()];
  saveState();
  render();
});
$("intervalPreset").addEventListener("change", () => {
  state.settings.intervalPreset = $("intervalPreset").value;
  saveState();
});
$("autoSpeak").addEventListener("change", () => {
  state.settings.autoSpeak = $("autoSpeak").checked;
  saveState();
});
$("speechStyle").addEventListener("change", () => {
  state.settings.speechStyle = $("speechStyle").value;
  saveState();
});
$("testVoice").addEventListener("click", () => {
  speak(currentItem() || items[0]);
});
$("copyLink").addEventListener("click", copyShareLink);
$("resetProgress").addEventListener("click", () => {
  if (!confirm("确定重置所有背诵进度吗？")) return;
  state.progress = {};
  state.daily = {};
  saveState();
  render();
});
$("libraryList").addEventListener("click", (event) => {
  const button = event.target.closest("[data-id]");
  if (button) speak(items.find((item) => item.id === button.dataset.id));
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("service-worker.js").catch(() => {});
}

if ("speechSynthesis" in window) {
  window.speechSynthesis.onvoiceschanged = () => {};
  window.speechSynthesis.getVoices();
}

render();
