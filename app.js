/* =========================================================
   투자일지 앱
   - 브라우저에 자동 저장(localStorage)
   - [데이터 저장]  → 투자일지_데이터.json 파일 하나에 1년치 누적
   - [데이터 불러오기] → 그 파일을 다시 읽어 오기
   - [PDF 내보내기] → 인쇄 창에서 "PDF로 저장"
   ========================================================= */

const STORAGE_KEY = "investJournal.v1";
const DATA_FILE_NAME = "투자일지_데이터.json";

/* ---------- 기본값: 처음 열었을 때 들어가는 내용 ---------- */
const DEFAULT_PRINCIPLES = [
  "투자금은 4년간 쓰지 않는 돈",
  "주식 60 : 현금 40 (평가금 기준, 55~65% 안이면 그대로 두기)",
  "나스닥100 지수 중심으로 투자",
  "분할매수: 고점 대비 -10% 1차, -20% 2차, -30%에서 두 배 규모",
  "계좌는 매달 매수일과 하락 알림이 울릴 때만 본다",
];
const DATA_VERSION = 5;

/* 분할 단계
   - dir: "down" = 하락(고점 대비), "up" = 상승(마지막 리밸런싱 때 지수 대비)
   - threshold: 기준(%) / desc: 할 일
   - events: 실행 체크 이력 [{ m: "2026-11", done: true }]
     → 어떤 달을 열든 '그 달 기준' 체크 상태를 보여 줌 (초기화하기 전까지 다음 달에도 이어짐) */
const DEFAULT_STAGES = [
  { id: "d1", dir: "down", threshold: 10, desc: "매수", events: [] },
  { id: "d2", dir: "down", threshold: 20, desc: "매수", events: [] },
  { id: "d3", dir: "down", threshold: 30, desc: "두 배 규모 매수", events: [] },
  ...defaultUpStages(),
];
function defaultUpStages() {
  return [
    { id: "u1", dir: "up", threshold: 20, desc: "비중 점검", events: [] },
    { id: "u2", dir: "up", threshold: 30, desc: "매도 고려", events: [] },
  ];
}

/* m 달 기준으로 체크돼 있는지 / 언제 실행했는지 */
function lastEvent(s, m = month) {
  return (s.events || []).filter(ev => ev.m <= m).sort((a, b) => a.m.localeCompare(b.m)).pop() || null;
}
function stageDoneAt(s, m = month) { const ev = lastEvent(s, m); return !!(ev && ev.done); }
function stageDoneMonth(s, m = month) { const ev = lastEvent(s, m); return ev && ev.done ? ev.m : ""; }
/* m 달에 체크 / 해제. 같은 달에 다시 누르면 그 달 기록만 바뀜 */
function setStageDone(s, m, done) {
  s.events = (s.events || []).filter(ev => ev.m !== m);
  if (stageDoneAt(s, m) !== done) s.events.push({ m, done });
  s.events.sort((a, b) => a.m.localeCompare(b.m));
}
const DIR_NAME = { down: "하락", up: "상승" };
const DIR_SIGN = { down: "-", up: "+" };
function newId() { return "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

const TARGET_STOCK_RATIO = 60;   // 목표 주식 비중(%)
const BAND_MIN = 55;             // 이 범위 안이면 리밸런싱하지 않기
const BAND_MAX = 65;
const TRADE_REASONS = ["분할매수 원칙", "충동", "기타"];

function emptyEntry() {
  return {
    writtenDate: todayStr(),
    stockValue: null,   // 주식 평가금(원) - 계좌 숫자 그대로 입력
    cash: null,         // 현금(원) - 직접 입력
    total: null,        // 자동 계산
    stockRatio: null,   // 자동 계산(%)
    prevTotalManual: null,
    peak: null,
    current: null,
    trades: [],
    principleSignal: "",
    principleReason: "",
    changeToggle: false,
    changeMemo: "",
    anxiety: 0,
    greed: 0,
    weather: "",
    impulses: [],
    news: [{ text: "", tone: "" }, { text: "", tone: "" }, { text: "", tone: "" }],
    book: { title: "", quote: "", rating: 0 },
    keep: "",
    drop: "",
    fieldTrip: { done: false, area: "", memo: "" },
    prediction: { dir: "", reason: "" },
    predictionReview: "",
    watch: "",
  };
}

/* ---------- 상태 ---------- */
let data = loadData();
let month = thisMonth();

/* ---------- 날짜 도우미 ---------- */
function pad(n) { return String(n).padStart(2, "0"); }
function todayStr() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function thisMonth() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
function shiftMonth(m, diff) {
  const [y, mo] = m.split("-").map(Number);
  const d = new Date(y, mo - 1 + diff, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function monthLabel(m) { const [y, mo] = m.split("-"); return `${y}년 ${Number(mo)}월`; }

/* ---------- 저장 / 불러오기 ---------- */
function freshData() {
  return {
    version: DATA_VERSION,
    settings: { regularAmount: null, baseIndex: null },   // 정기 매수 금액(만원), 기준 지수 직접 입력값
    principles: [...DEFAULT_PRINCIPLES],
    stages: DEFAULT_STAGES.map(s => ({ ...s })),
    stageLog: [],   // 단계 변경 · 실행 · 초기화 기록 [{ month, text, key }]
    entries: {},
    unsavedToFile: false,
  };
}

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch (e) { /* 저장소를 못 쓰는 환경이면 새로 시작 */ }
  return freshData();
}

function normalize(d) {
  const base = freshData();
  const out = {
    ...base,
    ...d,
    settings: { ...base.settings, ...(d.settings || {}) },
    principles: Array.isArray(d.principles) ? d.principles : base.principles,
    stages: Array.isArray(d.stages) ? d.stages : base.stages,
    stageLog: Array.isArray(d.stageLog) ? d.stageLog : [],
    entries: d.entries && typeof d.entries === "object" ? d.entries : {},
  };
  // 예전 버전(1) 데이터: 새 원칙 한 줄 추가
  if ((d.version || 1) < 2) {
    const line = DEFAULT_PRINCIPLES[DEFAULT_PRINCIPLES.length - 1];
    if (!out.principles.includes(line)) out.principles.push(line);
  }
  // 버전 2 이하: 비중 원칙 문구를 평가금 기준으로 바꾸기
  if ((d.version || 1) < 3) {
    const i = out.principles.indexOf("주식 60 : 현금 40 비중 유지");
    if (i >= 0) out.principles[i] = DEFAULT_PRINCIPLES[1];
  }
  // 버전 3 이하: 하락 단계에 방향 · id 붙이고, 상승 기본 단계 추가 (실행 체크는 그대로)
  if ((d.version || 1) < 4) {
    out.stages = out.stages.map(s => ({
      id: s.id || newId(),
      dir: s.dir || "down",
      threshold: Number(s.threshold),
      desc: s.dir ? s.desc : (/두 배/.test(s.desc || "") ? "두 배 규모 매수" : "매수"),
      done: !!s.done,
      doneMonth: s.doneMonth || "",
    }));
    if (!out.stages.some(s => s.dir === "up")) out.stages.push(...defaultUpStages());
  }
  // 버전 4 이하: 실행 체크(done · doneMonth)를 달별 이력(events)으로 바꾸기
  if ((d.version || 1) < 5) {
    out.stages = out.stages.map(s => {
      const { done, doneMonth, ...rest } = s;
      return { ...rest, events: s.events || (done ? [{ m: doneMonth || thisMonth(), done: true }] : []) };
    });
  }
  out.version = DATA_VERSION;
  return out;
}

function save(markDirty = true) {
  if (markDirty) data.unsavedToFile = true;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { /* 무시 */ }
  updateStatus();
}

function updateStatus() {
  const el = document.getElementById("saveStatus");
  if (data.unsavedToFile) {
    el.textContent = "자동 저장됨 · 데이터 파일에는 아직 저장 안 됨";
    el.classList.add("warn");
  } else {
    el.textContent = "자동 저장됨 · 데이터 파일과 같음";
    el.classList.remove("warn");
  }
}

function exportData() {
  data.unsavedToFile = false;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = DATA_FILE_NAME;
  a.click();
  URL.revokeObjectURL(a.href);
  save(false);
}

function importData(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (!parsed.entries) throw new Error("형식이 달라요");
      data = normalize(parsed);
      data.unsavedToFile = false;
      save(false);
      renderAll();
    } catch (e) {
      document.getElementById("saveStatus").textContent = "파일을 읽지 못했어요. 투자일지 데이터 파일인지 확인해 주세요.";
    }
  };
  reader.readAsText(file);
}

/* 주식 평가금 + 현금으로 총액과 주식 비중 계산 (평가금 기준) */
function computeTotals(e) {
  const s = hasNumber(e.stockValue) ? Number(e.stockValue) : null;
  const c = hasNumber(e.cash) ? Number(e.cash) : null;
  if (s === null && c === null) { e.total = null; e.stockRatio = null; return; }
  const total = (s || 0) + (c || 0);
  e.total = total;
  e.stockRatio = total > 0 ? Math.round((s || 0) / total * 1000) / 10 : null;
}

/* ---------- 현재 달 기록 ---------- */
/* m 달 이전 기록 중 가장 최근 고점 (새 달을 열면 이어받기) */
function lastPeakBefore(m) {
  const months = Object.keys(data.entries).filter(k => k < m && hasNumber(data.entries[k].peak)).sort();
  return months.length ? Number(data.entries[months[months.length - 1]].peak) : null;
}

function entry() {
  if (!data.entries[month]) {
    data.entries[month] = emptyEntry();
    data.entries[month].peak = lastPeakBefore(month);   // 고점은 지난 기록에서 이어받기
  }
  // 예전 버전 데이터에 빠진 항목이 있으면 채워 넣기
  const e = data.entries[month];
  const base = emptyEntry();
  // 예전 방식(총액 + 비중 슬라이더)으로 쓴 달은 주식 평가금 · 현금으로 나눠 채우기
  if (e.stockValue === undefined && hasNumber(e.total)) {
    const r = hasNumber(e.stockRatio) ? Number(e.stockRatio) : TARGET_STOCK_RATIO;
    e.stockValue = Math.round(Number(e.total) * r / 100);
    e.cash = Number(e.total) - e.stockValue;
  }
  for (const k in base) if (e[k] === undefined) e[k] = base[k];
  return e;
}
function prevEntry() { return data.entries[shiftMonth(month, -1)] || null; }

function getPath(obj, path) { return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function setPath(obj, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  const target = keys.reduce((o, k) => (o[k] ??= {}), obj);
  target[last] = value;
}

/* 매달 일지에 아무 내용이 없으면 저장하지 않기 위해 사용 */
function hasNumber(v) { return v !== null && v !== "" && !isNaN(v); }
function fmt(n) { return Math.round(n).toLocaleString("ko-KR"); }
/* 원 단위 금액을 그래프용으로 짧게: 201,407,945원 → '20,141만' */
function fmtMan(won) { return `${fmt(won / 10000)}만`; }

/* =========================================================
   화면 그리기
   ========================================================= */
function renderAll() {
  document.getElementById("monthPicker").value = month;
  document.getElementById("titleMonth").textContent = monthLabel(month);
  document.title = `투자일지_${month}`;
  renderPrinciples();
  renderRegularSetting();
  renderBinds();
  renderTrades();
  renderStages();
  renderSignals();
  renderLevels();
  renderChoices();
  renderNews();
  renderStars();
  renderReview();
  refresh();
  updateStatus();
}

/* data-bind 가 붙은 입력칸 채우기 */
function renderBinds() {
  const e = entry();
  document.querySelectorAll("[data-bind]").forEach(el => {
    const v = getPath(e, el.dataset.bind);
    if (el.type === "checkbox") el.checked = !!v;
    else el.value = v ?? "";
    if (el.tagName === "TEXTAREA") autoGrow(el);
  });
}

/* 숫자 계산 · 게이지 · 보이기/숨기기 · 그래프 갱신 */
function refresh() {
  const e = entry();
  const p = prevEntry();

  // 작성일 (PDF용)
  document.getElementById("writtenPrint").textContent = e.writtenDate ? `작성일 ${e.writtenDate.replaceAll("-", ".")}` : "";

  // 총 평가금 = 주식 평가금 + 현금 (자동 계산, 그래프에도 이 값을 사용)
  computeTotals(e);
  document.getElementById("totalValue").textContent = hasNumber(e.total) ? fmt(e.total) : "–";
  // PDF용: 입력칸 대신 쉼표 넣은 굵은 숫자로 보여 주기
  document.getElementById("printStockValue").textContent = hasNumber(e.stockValue) ? fmt(e.stockValue) : "–";
  document.getElementById("printCash").textContent = hasNumber(e.cash) ? fmt(e.cash) : "–";
  // 지수는 소수점이 있을 수 있어서 소수 둘째 자리까지 살림 (fmtIndex)
  document.getElementById("printPeak").textContent = fmtIndex(e.peak);
  document.getElementById("printCurrent").textContent = fmtIndex(e.current);

  // 지난달 총액: 지난달 기록이 있으면 자동, 없으면 직접 입력
  const prevAuto = p && hasNumber(p.total) ? Number(p.total) : null;
  document.getElementById("prevManualWrap").classList.toggle("hidden", prevAuto !== null);
  const prevTotal = prevAuto ?? (hasNumber(e.prevTotalManual) ? Number(e.prevTotalManual) : null);

  // 전월 대비 (총 평가금 칸 아래 작게)
  const ds = document.getElementById("deltaSub");
  ds.classList.remove("up", "down", "no-print");
  if (hasNumber(e.total) && prevTotal) {
    const diff = Number(e.total) - prevTotal;
    const pct = (diff / prevTotal) * 100;
    ds.textContent = `지난달 대비 ${pct >= 0 ? "+" : ""}${pct.toFixed(1)}% (${diff >= 0 ? "+" : ""}${fmt(diff)}원)`;
    ds.classList.add(diff >= 0 ? "up" : "down");
  } else {
    ds.textContent = prevAuto === null ? "지난달 기록이 없으면 아래에 직접 입력" : "";
    ds.classList.add("no-print");   // PDF에는 입력칸이 없으니 안내 문구도 숨김
  }

  // 주식 : 현금 도넛 + 리밸런싱 범위 확인
  const donut = document.getElementById("donut");
  const rv = document.getElementById("ratioValue");
  const st = document.getElementById("ratioStatus");
  if (hasNumber(e.stockRatio) && hasNumber(e.total)) {
    const r = Number(e.stockRatio);
    donut.style.background = `conic-gradient(var(--blue) 0 ${r}%, var(--blue-light) ${r}% 100%)`;
    rv.textContent = `${Math.round(r)} : ${100 - Math.round(r)}`;
    if (r < BAND_MIN || r > BAND_MAX) {
      st.className = "ratio-status check";
      st.textContent = `리밸런싱 확인 · 범위 ${BAND_MIN}~${BAND_MAX}% 밖`;
    } else {
      st.className = "ratio-status ok";
      st.textContent = `범위 안 (${BAND_MIN}~${BAND_MAX}%) · 그대로 두기`;
    }
  } else {
    donut.style.background = "var(--line)";
    rv.textContent = "–";
    st.className = "ratio-status";
    st.textContent = `목표 ${TARGET_STOCK_RATIO}%, 범위 ${BAND_MIN}~${BAND_MAX}%`;
  }

  // 범위를 벗어나면 리밸런싱 기록 방법 안내 (잊지 않도록)
  const outOfBand = hasNumber(e.stockRatio) && (Number(e.stockRatio) < BAND_MIN || Number(e.stockRatio) > BAND_MAX);
  const rebalancedThisMonth = e.trades.some(t => t.kind === "리밸런싱");
  document.getElementById("rebalanceHint").classList.toggle("hidden", !outOfBand || rebalancedThisMonth);

  renderPosition();
  renderStages();

  // 보이기 / 숨기기
  const reasonBox = document.getElementById("signalReason");
  reasonBox.classList.toggle("hidden", !["green", "yellow", "red"].includes(e.principleSignal));
  reasonBox.placeholder = e.principleSignal === "green"
    ? "어떻게 지켰는지, 소감을 한두 줄로 적어 보세요"
    : "왜 그랬는지 한두 줄로 적어 보세요";
  document.getElementById("changeBlock").classList.toggle("hidden", !e.changeToggle);
  // 숨겨져 있던 칸은 높이 계산이 안 돼 있어서, 보이게 된 뒤 적은 만큼 다시 늘려 줌
  ["signalReason", "changeBlock"].forEach(id => {
    const el = document.getElementById(id);
    if (!el.classList.contains("hidden")) (el.tagName === "TEXTAREA" ? [el] : el.querySelectorAll("textarea")).forEach(autoGrow);
  });
  document.getElementById("fieldTripBlock").classList.toggle("hidden", !e.fieldTrip.done);
  document.getElementById("tradeEmpty").classList.toggle("hidden", e.trades.length > 0);

  // 감정 점수 숫자
  document.getElementById("anxietyNum").textContent = e.anxiety ? `${e.anxiety} / 5` : "";
  document.getElementById("greedNum").textContent = e.greed ? `${e.greed} / 5` : "";

  renderCharts();
}

function drawdown(e) {
  if (!hasNumber(e.peak) || !hasNumber(e.current) || Number(e.peak) <= 0) return null;
  return Math.max(0, (Number(e.peak) - Number(e.current)) / Number(e.peak) * 100);
}

const fmtIndex = v => hasNumber(v) ? Number(v).toLocaleString("ko-KR", { maximumFractionDigits: 2 }) : "–";

/* 기준 지수: 이 달까지의 기록 중 가장 최근 리밸런싱 때 지수 (없으면 직접 입력값)
   → 다음 리밸런싱을 기록할 때까지 매달 자동으로 이어짐 */
function baseIndexInfo(m = month) {
  const months = Object.keys(data.entries).filter(k => k <= m).sort();
  for (let i = months.length - 1; i >= 0; i--) {
    const trades = (data.entries[months[i]].trades || []).filter(t => t.kind === "리밸런싱" && hasNumber(t.indexAt));
    if (trades.length) {
      const t = trades[trades.length - 1];
      return { value: Number(t.indexAt), month: months[i], date: t.date, auto: true };
    }
  }
  const v = data.settings.baseIndex;
  return { value: hasNumber(v) ? Number(v) : null, auto: false };
}

/* 기준 지수 대비 상승률 (내려가 있으면 음수) */
function riseFromBase(e) {
  const b = baseIndexInfo().value;
  if (!b || !hasNumber(e.current)) return null;
  return (Number(e.current) - b) / b * 100;
}

function stagesOf(dir) {
  return data.stages.filter(s => s.dir === dir).sort((a, b) => a.threshold - b.threshold);
}
function stageText(s) { return `${DIR_NAME[s.dir]} ${DIR_SIGN[s.dir]}${s.threshold}% ${s.desc}`.trim(); }

/* 게이지 하나 그리기: 단계 기준마다 눈금 */
function drawGauge(box, dir, value, title) {
  const list = stagesOf(dir);
  const maxT = Math.max(0, ...list.map(s => s.threshold));
  const range = Math.max(40, Math.ceil((maxT + 5) / 10) * 10);
  const pct = v => `${Math.min(Math.max(v, 0), range) / range * 100}%`;
  const sign = DIR_SIGN[dir];
  box.innerHTML = `
    <div class="gauge-head"><span>${title}</span><b class="gauge-val"></b></div>
    <div class="gauge-track"><div class="gauge-fill ${dir}"></div></div>
    <div class="gauge-labels"></div>`;
  const track = box.querySelector(".gauge-track");
  const labels = box.querySelector(".gauge-labels");
  const addLabel = (v, cls = "") => {
    const sp = document.createElement("span");
    sp.className = cls;
    sp.style.left = pct(v);
    sp.textContent = v === 0 ? "0%" : `${sign}${v}%`;
    labels.appendChild(sp);
  };
  // 눈금은 모두 그리고, 글자는 너무 붙으면(구간의 8% 이내) 건너뛰어 겹치지 않게
  const gap = range * 0.08;
  let lastLabel = 0;
  addLabel(0, "first");
  list.forEach(s => {
    const t = document.createElement("span");
    t.className = "tick" + (stageDoneAt(s) ? " done" : "");
    t.style.left = pct(s.threshold);
    t.title = `${sign}${s.threshold}% ${s.desc}`;
    track.appendChild(t);
    if (s.threshold - lastLabel >= gap && range - s.threshold >= gap) {
      addLabel(s.threshold);
      lastLabel = s.threshold;
    }
  });
  addLabel(range, "last");
  const fill = box.querySelector(".gauge-fill");
  fill.style.width = value === null ? "0%" : pct(value);
  box.querySelector(".gauge-val").textContent =
    value === null ? "" : `${value < 0 ? "-" : sign}${Math.abs(value).toFixed(1)}%`;
}

/* 다음 단계까지 남은 거리 문구 */
function nextStageMsg(dir, value) {
  const next = stagesOf(dir).find(s => !stageDoneAt(s));
  if (value === null || !next) return "";
  const name = `${DIR_NAME[dir]} ${DIR_SIGN[dir]}${next.threshold}% ${next.desc}`;
  return value >= next.threshold ? `${name} 기준 도달` : `${name}까지 ${(next.threshold - value).toFixed(1)}%p`;
}

/* 나스닥100 위치: 기준 지수 표시 + 하락 · 상승 게이지 */
function renderPosition() {
  const e = entry();
  const info = baseIndexInfo();
  const input = document.getElementById("baseIndexInput");
  const auto = document.getElementById("baseIndexAuto");
  const src = document.getElementById("baseSource");
  // 리밸런싱 기록이 있으면 자동값을 보여 주고, 없으면 직접 입력칸
  input.classList.toggle("hidden", info.auto);
  auto.classList.toggle("hidden", !info.auto);
  // 안내는 짧게, 자세한 설명은 마우스를 올리면 보이게(title)
  if (info.auto) {
    input.value = info.value;   // 숨겨진 칸이지만 값이 있어야 PDF에서 이 항목이 빠지지 않음
    auto.textContent = fmtIndex(info.value);
    src.textContent = `${monthLabel(info.month)} 리밸런싱`;
    src.title = "마지막 리밸런싱 때 지수예요. 다음 리밸런싱을 기록하면 자동으로 바뀌어요.";
  } else {
    if (document.activeElement !== input) input.value = hasNumber(data.settings.baseIndex) ? data.settings.baseIndex : "";
    src.textContent = "리밸런싱 기록 전까지 직접 입력";
    src.title = "매매 내역에 [+ 리밸런싱]을 기록하면 그때 지수가 자동으로 기준 지수가 돼요.";
  }
  document.getElementById("printBase").textContent = fmtIndex(info.value);

  const dd = drawdown(e);
  const rise = riseFromBase(e);
  drawGauge(document.getElementById("gaugeDown"), "down", dd, "하락 (고점 대비)");
  drawGauge(document.getElementById("gaugeUp"), "up", rise, "상승 (기준 지수 대비)");

  const parts = [nextStageMsg("down", dd), nextStageMsg("up", rise)].filter(Boolean);
  document.getElementById("gaugeText").textContent = parts.length
    ? parts.join(" · ")
    : (dd === null && rise === null ? "고점 · 월말 지수 · 기준 지수를 넣으면 자동으로 계산돼요." : "");
}

/* ---------- 내 투자 원칙 ---------- */
// 평소: 2단 글머리표 목록 / 수정 중: 메모장 칸 하나 (한 줄 = 원칙 하나)
let editingPrinciples = false;
function renderPrinciples() {
  const ul = document.getElementById("principleList");
  ul.innerHTML = "";
  data.principles.forEach(text => {
    const li = document.createElement("li");
    li.textContent = text;
    ul.appendChild(li);
  });
  const memo = document.getElementById("principleMemo");
  if (editingPrinciples) {
    memo.value = data.principles.join("\n");
    autoGrow(memo);
    memo.focus();
  }
  document.querySelector(".principles").classList.toggle("editing", editingPrinciples);
  document.getElementById("editPrinciplesBtn").textContent = editingPrinciples ? "완료" : "수정";
}

/* ---------- 매매 내역 ---------- */
function renderTrades() {
  const list = document.getElementById("tradeList");
  list.innerHTML = "";
  entry().trades.forEach((t, i) => {
    if (t.regular) { list.appendChild(regularTradeRow(t, i)); return; }
    if (t.kind === "리밸런싱") { list.appendChild(rebalanceTradeRow(t, i)); return; }
    const row = document.createElement("div");
    row.className = "trade";
    row.innerHTML = `
      <span class="trade-kind ${t.kind === "매도" ? "sell" : ""}"></span>
      <div class="trade-main">
        <input type="date" data-t="date" />
        <input type="number" inputmode="numeric" data-t="amount" placeholder="금액" /><span class="unit">만원</span>
      </div>
      <button class="trade-del no-print" title="삭제" aria-label="삭제">×</button>
      <div class="chip-row"></div>
      <input type="text" class="trade-memo" data-t="memo" placeholder="왜 거래했는지 한 줄" />`;
    row.querySelector(".trade-kind").textContent = t.kind;
    row.querySelectorAll("[data-t]").forEach(inp => {
      inp.value = t[inp.dataset.t] ?? "";
      inp.addEventListener("input", () => { t[inp.dataset.t] = inp.value; save(); });
    });
    const chips = row.querySelector(".chip-row");
    TRADE_REASONS.forEach(reason => {
      const b = document.createElement("button");
      b.className = "chip" + (t.reason === reason ? " on" : "");
      b.textContent = reason;
      b.addEventListener("click", () => {
        t.reason = t.reason === reason ? "" : reason;
        save(); renderTrades();
      });
      chips.appendChild(b);
    });
    row.querySelector(".trade-del").addEventListener("click", () => {
      entry().trades.splice(i, 1);
      save(); renderTrades(); refresh();
    });
    list.appendChild(row);
  });
}

/* 정기 매수 줄: 날짜와 금액만 (이유는 '적립'으로 고정, 메모 없음) */
function regularTradeRow(t, i) {
  const row = document.createElement("div");
  row.className = "trade regular";
  row.innerHTML = `
    <span class="trade-kind">정기 매수</span>
    <div class="trade-main">
      <input type="date" data-t="date" />
      <input type="number" inputmode="numeric" data-t="amount" placeholder="금액" title="이번 달만 다르면 여기서 고치기" /><span class="unit">만원</span>
    </div>
    <button class="trade-del no-print" title="삭제" aria-label="삭제">×</button>`;
  row.querySelectorAll("[data-t]").forEach(inp => {
    inp.value = t[inp.dataset.t] ?? "";
    inp.addEventListener("input", () => { t[inp.dataset.t] = inp.value; save(); });
  });
  row.querySelector(".trade-del").addEventListener("click", () => {
    entry().trades.splice(i, 1);
    save(); renderTrades(); refresh();
  });
  return row;
}

/* 리밸런싱 줄: 날짜 + 실행 때 지수(→ 기준 지수로 자동 사용) + 메모 */
function rebalanceTradeRow(t, i) {
  const row = document.createElement("div");
  row.className = "trade rebal";
  row.innerHTML = `
    <span class="trade-kind">리밸런싱</span>
    <div class="trade-main">
      <input type="date" data-t="date" />
      <input type="number" inputmode="decimal" data-t="indexAt" placeholder="실행 때 지수" title="이 지수가 상승 단계의 기준 지수가 돼요" />
    </div>
    <button class="trade-del no-print" title="삭제" aria-label="삭제">×</button>
    <input type="text" class="trade-memo" data-t="memo" placeholder="예: 주식 67% → 60%로 맞춤" />`;
  row.querySelectorAll("[data-t]").forEach(inp => {
    inp.value = t[inp.dataset.t] ?? "";
    inp.addEventListener("input", () => {
      t[inp.dataset.t] = inp.type === "number" ? (inp.value === "" ? null : Number(inp.value)) : inp.value;
      save();
      if (inp.dataset.t === "indexAt") { renderPosition(); renderStages(); }
    });
  });
  row.querySelector(".trade-del").addEventListener("click", () => {
    entry().trades.splice(i, 1);
    save(); renderTrades(); refresh();
  });
  return row;
}

/* 리밸런싱 기록 추가: 월말 지수를 미리 채우고, 상승 단계 체크는 새 기준에서 다시 시작 */
function addRebalanceTrade() {
  const e = entry();
  e.trades.push({ kind: "리밸런싱", date: todayStr(), indexAt: hasNumber(e.current) ? Number(e.current) : null, memo: "" });
  const upDone = data.stages.filter(s => s.dir === "up" && stageDoneAt(s));
  if (upDone.length) {
    upDone.forEach(s => setStageDone(s, month, false));
    addLog("리밸런싱 실행 → 상승 단계 초기화 (기준 지수 새로 시작)");
  } else {
    addLog("리밸런싱 실행 → 기준 지수 새로 시작");
  }
  save(); renderTrades(); refresh();
}

function renderRegularSetting() {
  const v = data.settings.regularAmount;
  document.getElementById("regularAmount").value = hasNumber(v) ? v : "";
}

function addRegularTrade() {
  const amt = data.settings.regularAmount;
  const hint = document.getElementById("regularHint");
  if (!hasNumber(amt) || Number(amt) <= 0) {
    hint.textContent = "정기 매수 금액을 먼저 정해 주세요";
    hint.classList.add("error");
    document.getElementById("regularAmount").focus();
    return;
  }
  entry().trades.push({ kind: "매수", regular: true, date: todayStr(), amount: amt, reason: "적립", memo: "" });
  save(); renderTrades(); refresh();
}

/* ---------- 분할 단계 (하락 · 상승) ---------- */
function addLog(text, key = "") {
  data.stageLog.push({ month, text, key });
}

function renderStages() {
  const box = document.getElementById("stageList");
  const e = entry();
  const value = { down: drawdown(e), up: riseFromBase(e) };
  box.innerHTML = "";
  ["down", "up"].forEach(dir => {
    const list = stagesOf(dir);
    const head = document.createElement("div");
    head.className = "stage-group-head";
    head.innerHTML = `<span></span><button class="btn-link no-print">초기화</button>`;
    head.querySelector("span").textContent = dir === "down" ? "하락 시 (고점 대비)" : "상승 시 (기준 지수 대비)";
    const reset = head.querySelector("button");
    reset.title = `${DIR_NAME[dir]} 단계 체크를 모두 풀어요`;
    reset.classList.toggle("hidden", !list.some(s => stageDoneAt(s)));
    reset.addEventListener("click", () => {
      if (!confirm(`${DIR_NAME[dir]} 단계의 실행 체크를 ${monthLabel(month)}부터 모두 풀까요? (기록에 남아요)`)) return;
      list.forEach(s => setStageDone(s, month, false));
      addLog(`${DIR_NAME[dir]} 단계 초기화`);
      save(); renderStages(); renderPosition();
    });
    box.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "stages";
    if (!list.length) {
      grid.innerHTML = `<p class="empty">단계가 없어요. [단계 설정]에서 추가할 수 있어요.</p>`;
    }
    list.forEach((s, i) => {
      const b = document.createElement("button");
      const v = value[dir];
      const reached = v !== null && v >= s.threshold;
      const done = stageDoneAt(s);          // 지금 열어 둔 달 기준
      const doneM = stageDoneMonth(s);
      b.className = `stage ${dir}` + (done ? " done" : "") + (reached ? " reached" : "");
      b.innerHTML = `<b></b><small></small>`;
      b.querySelector("b").textContent = `${i + 1}차 ${DIR_SIGN[dir]}${s.threshold}%` + (done ? " ✓" : "");
      b.querySelector("small").textContent = done ? `${s.desc} · ${monthLabel(doneM)} 실행` : s.desc;
      if (reached && !done) {
        const f = document.createElement("span");
        f.className = "flag";
        f.textContent = "기준 도달 · 실행 시점";
        b.appendChild(f);
      }
      b.addEventListener("click", () => {
        const key = `done:${s.id}`;
        if (!done) {
          setStageDone(s, month, true);
          addLog(`${stageText(s)} 실행`, key);
        } else {
          // 같은 달에 잘못 누른 체크를 푸는 거면 기록도 지우고, 아니면 '체크 해제'로 남김
          const j = data.stageLog.map(l => l.key === key && l.month === month).lastIndexOf(true);
          if (j >= 0) data.stageLog.splice(j, 1); else addLog(`${stageText(s)} 체크 해제`);
          setStageDone(s, month, false);
        }
        save(); renderStages(); renderPosition();
      });
      grid.appendChild(b);
    });
    box.appendChild(grid);
  });
  renderStageLog();
}

/* 단계 변경 기록: 화면은 전체(최근 순, 접기), PDF는 이번 달 것만 */
function renderStageLog() {
  const logs = data.stageLog;
  const list = document.getElementById("stageLogList");
  list.innerHTML = "";
  [...logs].reverse().forEach(l => {
    const li = document.createElement("li");
    li.textContent = `${monthLabel(l.month)} · ${l.text}`;
    list.appendChild(li);
  });
  document.getElementById("stageLogSummary").textContent = `단계 변경 기록 (${logs.length})`;
  document.getElementById("stageLogBox").classList.toggle("hidden", !logs.length);

  const mine = logs.filter(l => l.month === month);
  const pl = document.getElementById("stageLogPrint");
  pl.innerHTML = "";
  mine.forEach(l => {
    const li = document.createElement("li");
    li.textContent = l.text;
    pl.appendChild(li);
  });
  document.getElementById("stageLogPrintWrap").classList.toggle("hidden", !mine.length);
}

/* ---------- 단계 설정 (편집표) ---------- */
let stageDraft = null;   // 편집 중인 복사본 (완료를 눌러야 반영)
function openStageEditor() {
  stageDraft = data.stages.map(s => ({ ...s, events: [...(s.events || [])] }));
  renderStageEditor();
  document.getElementById("stageEditor").classList.remove("hidden");
  document.getElementById("stageList").classList.add("hidden");
  document.getElementById("editStagesBtn").textContent = "완료";
}

function renderStageEditor() {
  const box = document.getElementById("stageEditor");
  box.innerHTML = `<div class="stage-edit-row stage-edit-head"><span>방향</span><span>기준(%)</span><span>할 일</span><span></span></div>`;
  stageDraft.forEach((s, i) => {
    const row = document.createElement("div");
    row.className = "stage-edit-row";
    row.innerHTML = `
      <select><option value="down">하락</option><option value="up">상승</option></select>
      <input type="number" inputmode="decimal" step="0.5" min="0" placeholder="예: 22.5" />
      <input type="text" placeholder="예: 매수, 비중 점검" />
      <button class="trade-del" title="삭제" aria-label="삭제">×</button>`;
    const [sel, num, txt] = row.querySelectorAll("select, input");
    sel.value = s.dir; num.value = s.threshold ?? ""; txt.value = s.desc;
    sel.addEventListener("change", () => { s.dir = sel.value; });
    // '-22.5'처럼 부호를 붙여 적어도 숫자만 사용 (방향은 왼쪽에서 고름)
    num.addEventListener("input", () => { s.threshold = num.value === "" ? null : Math.abs(Number(num.value)); });
    txt.addEventListener("input", () => { s.desc = txt.value; });
    row.querySelector("button").addEventListener("click", () => { stageDraft.splice(i, 1); renderStageEditor(); });
    box.appendChild(row);
  });
  const foot = document.createElement("div");
  foot.className = "stage-edit-foot";
  foot.innerHTML = `<button class="btn btn-small">+ 단계 추가</button>
    <span class="hint">순서와 '1차, 2차'는 기준(%)에 맞춰 자동으로 정리돼요. 바뀐 내용은 기록에 남아요.</span>`;
  foot.querySelector("button").addEventListener("click", () => {
    stageDraft.push({ id: newId(), dir: "down", threshold: null, desc: "", events: [] });
    renderStageEditor();
    const rows = box.querySelectorAll(".stage-edit-row:not(.stage-edit-head)");
    rows[rows.length - 1]?.querySelector("input[type=number]")?.focus();
  });
  box.appendChild(foot);
}

function closeStageEditor() {
  // 기준이 빈 줄은 버림
  const next = stageDraft
    .filter(s => hasNumber(s.threshold) && Number(s.threshold) !== 0)
    .map(s => ({ ...s, threshold: Math.abs(Number(s.threshold)), desc: (s.desc || "").trim() }));
  // 바뀐 점을 기록으로
  const before = new Map(data.stages.map(s => [s.id, s]));
  next.forEach(s => {
    const o = before.get(s.id);
    if (!o) { addLog(`${stageText(s)} 추가`); return; }
    before.delete(s.id);
    if (o.dir !== s.dir || o.threshold !== s.threshold) {
      addLog(`${DIR_NAME[o.dir]} ${DIR_SIGN[o.dir]}${o.threshold}% → ${DIR_NAME[s.dir]} ${DIR_SIGN[s.dir]}${s.threshold}% (${s.desc})`);
    } else if (o.desc !== s.desc) {
      addLog(`${DIR_NAME[s.dir]} ${DIR_SIGN[s.dir]}${s.threshold}% 할 일: ${o.desc || "(없음)"} → ${s.desc || "(없음)"}`);
    }
  });
  before.forEach(o => addLog(`${stageText(o)} 삭제`));
  data.stages = next;
  stageDraft = null;
  document.getElementById("stageEditor").classList.add("hidden");
  document.getElementById("stageList").classList.remove("hidden");
  document.getElementById("editStagesBtn").textContent = "단계 설정";
  save(); renderStages(); renderPosition();
}

/* ---------- 원칙 준수 신호등 ---------- */
function renderSignals() {
  const cur = entry().principleSignal;
  document.querySelectorAll("[data-signal]").forEach(b => b.classList.toggle("on", b.dataset.signal === cur));
}

/* ---------- 감정 막대 (클릭한 칸까지 채우기, 같은 칸 다시 누르면 0) ---------- */
function renderLevels() {
  document.querySelectorAll("[data-level]").forEach(bar => {
    const key = bar.dataset.level;
    const val = entry()[key] || 0;
    bar.innerHTML = "";
    for (let i = 1; i <= 5; i++) {
      const b = document.createElement("button");
      b.className = `l${i}` + (i <= val ? " fill" : "");
      b.setAttribute("aria-label", `${i}점`);
      b.addEventListener("click", () => {
        entry()[key] = entry()[key] === i ? 0 : i;
        save(); renderLevels(); refresh();
      });
      bar.appendChild(b);
    }
  });
}

/* ---------- 단일 선택(날씨, 예측) · 여러 개 선택(충동) ---------- */
function renderChoices() {
  const e = entry();
  document.querySelectorAll("[data-single]").forEach(group => {
    const cur = getPath(e, group.dataset.single);
    group.querySelectorAll("[data-value]").forEach(b => b.classList.toggle("on", b.dataset.value === cur));
  });
  document.querySelectorAll("[data-multi]").forEach(group => {
    const arr = getPath(e, group.dataset.multi) || [];
    group.querySelectorAll("[data-value]").forEach(b => b.classList.toggle("on", arr.includes(b.dataset.value)));
  });
}

/* ---------- 뉴스 3줄 (호재/악재 토글) ---------- */
const TONES = { "": "중립", good: "호재", bad: "악재" };
function renderNews() {
  const list = document.getElementById("newsList");
  list.innerHTML = "";
  entry().news.forEach(n => {
    const row = document.createElement("div");
    row.className = "news";
    row.innerHTML = `<button class="tone"></button><input type="text" placeholder="뉴스 한 줄" />`;
    const tone = row.querySelector(".tone");
    const inp = row.querySelector("input");
    tone.textContent = TONES[n.tone];
    tone.className = "tone " + n.tone;
    tone.addEventListener("click", () => {
      n.tone = n.tone === "" ? "good" : n.tone === "good" ? "bad" : "";
      save(); renderNews();
    });
    inp.value = n.text;
    inp.addEventListener("input", () => { n.text = inp.value; save(); });
    list.appendChild(row);
  });
}

/* ---------- 책 별점 ---------- */
function renderStars() {
  const box = document.getElementById("stars");
  const rating = entry().book.rating || 0;
  box.innerHTML = "";
  for (let i = 1; i <= 5; i++) {
    const b = document.createElement("button");
    b.textContent = "★";
    b.className = i <= rating ? "on" : "";
    b.setAttribute("aria-label", `별 ${i}개`);
    b.addEventListener("click", () => {
      entry().book.rating = entry().book.rating === i ? 0 : i;
      save(); renderStars();
    });
    box.appendChild(b);
  }
}

/* ---------- 지난달 예측 돌아보기 ---------- */
const DIR_TEXT = { up: "⬆️ 오를 것", flat: "➡️ 비슷", down: "⬇️ 내릴 것" };
function renderReview() {
  const box = document.getElementById("reviewBox");
  const p = prevEntry();
  const e = entry();
  box.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.className = "review";

  if (!p || !p.prediction || !p.prediction.dir) {
    wrap.innerHTML = `<p class="hint">지난달 예측이 없어요. 이번 달 예측부터 시작해 봐요.</p>`;
    box.appendChild(wrap);
    return;
  }

  const said = document.createElement("p");
  said.textContent = `지난달의 나: ${DIR_TEXT[p.prediction.dir]}${p.prediction.reason ? ` — "${p.prediction.reason}"` : ""}`;
  wrap.appendChild(said);

  if (hasNumber(p.current) && hasNumber(e.current)) {
    const chg = (Number(e.current) - Number(p.current)) / Number(p.current) * 100;
    const actual = document.createElement("p");
    actual.textContent = `실제: 월말 지수 ${fmt(p.current)} → ${fmt(e.current)} (${chg >= 0 ? "+" : ""}${chg.toFixed(1)}%)`;
    wrap.appendChild(actual);
  }

  const row = document.createElement("div");
  row.className = "choice-row";
  ["맞았다", "반반", "틀렸다"].forEach(v => {
    const b = document.createElement("button");
    b.className = "choice" + (e.predictionReview === v ? " on" : "");
    b.textContent = v;
    b.addEventListener("click", () => {
      e.predictionReview = e.predictionReview === v ? "" : v;
      save(); renderReview();
    });
    row.appendChild(b);
  });
  wrap.appendChild(row);
  box.appendChild(wrap);
}

/* =========================================================
   자산 추이 그래프 (주식·현금 누적 막대 + 총액 선)
   - 화면: 작게, 금액 숫자 없이 흐름만
   - PDF: 크게, 금액 눈금 포함
   ========================================================= */
function chartPoints() {
  const pts = [];
  for (let i = 11; i >= 0; i--) {
    const m = shiftMonth(month, -i);
    const e = data.entries[m];
    const signal = (e && e.principleSignal) || "";
    const rebal = !!(e && (e.trades || []).some(t => t.kind === "리밸런싱"));   // 리밸런싱한 달
    if (e && (hasNumber(e.stockValue) || hasNumber(e.cash))) computeTotals(e);
    if (e && hasNumber(e.total)) {
      const total = Number(e.total);
      // 입력한 주식 평가금 · 현금을 그대로 사용 (예전 방식 기록만 비율로 나눔)
      const stock = hasNumber(e.stockValue) ? Number(e.stockValue)
        : total * Number(e.stockRatio ?? TARGET_STOCK_RATIO) / 100;
      const cash = hasNumber(e.cash) ? Number(e.cash) : total - stock;
      pts.push({ m, signal, rebal, total, stock, cash, ratio: total > 0 ? stock / total * 100 : 0 });
    } else {
      pts.push({ m, signal, rebal, total: null });
    }
  }
  return pts;
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  return Math.ceil(v / p) * p;
}

// 원칙 점검 신호등 (PDF 그래프 아래 한 줄). 흑백 인쇄에서도 구분되게 기호를 함께 씀
const SIGNAL_MARK = {
  green:  { fill: "#639922", mark: "✓", label: "지킨 달" },
  yellow: { fill: "#EF9F27", mark: "△", label: "애매" },
  red:    { fill: "#E24B4A", mark: "✕", label: "어김" },
  "":     { fill: "none",    mark: "",  label: "기록 없음" },
};

function buildChart({ width, height, showAxis, showSignals = false }) {
  const pts = chartPoints();
  const anyRebal = pts.some(p => p.rebal);
  // 리밸런싱 표시가 있으면 위쪽에 글자 들어갈 자리를 조금 더 둠
  // PDF는 월 아래에 '주식 비중' 줄과 '원칙' 줄이 들어가서 아래 여백을 더 둠
  const maxV = niceMax(Math.max(...pts.map(p => p.total || 0)) * 1.1);
  // 눈금 글자 길이에 맞춰 왼쪽 여백을 잡아서 앞자리가 잘리지 않게
  const axisW = fmtMan(maxV).length * 7 + 16;
  const left = showAxis ? Math.max(56, axisW) : 8, right = 8, top = anyRebal ? 26 : 12, bottom = showSignals ? 74 : 22;
  const w = width - left - right, h = height - top - bottom;
  const slot = w / pts.length;
  const bw = Math.min(slot * 0.55, 34);
  const y = v => top + h - (v / maxV) * h;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "최근 12개월 주식·현금 자산 추이");
  const add = (tag, attrs, text) => {
    const el = document.createElementNS(NS, tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (text !== undefined) el.textContent = text;
    svg.appendChild(el);
    return el;
  };

  // 눈금 (PDF용). 기록이 하나도 없으면 '0만, 1만…' 같은 의미 없는 눈금 대신 바닥선만
  const hasData = pts.some(p => p.total !== null);
  if (showAxis && hasData) {
    for (let i = 0; i <= 4; i++) {
      const v = (maxV / 4) * i;
      add("line", { x1: left, x2: width - right, y1: y(v), y2: y(v), stroke: "#E8E6DF", "stroke-width": 1 });
      add("text", { x: left - 8, y: y(v) + 4, "text-anchor": "end", class: "chart-label" }, fmtMan(v));
    }
  } else {
    add("line", { x1: left, x2: width - right, y1: top + h, y2: top + h, stroke: "#D3D1C7", "stroke-width": 1 });
  }

  // 리밸런싱한 달: 막대 뒤에 초록 점선 + 위에 '리밸런싱' 글자 (자주 안 하니까 눈에 띄게)
  // (실제 그리기는 숫자 라벨 위치가 정해진 뒤, 맨 아래 drawRebalMarks에서)
  const labelTop = {};   // 달별 숫자 라벨(PDF) 또는 점(화면)의 맨 윗부분 y
  const drawRebalMarks = () => pts.forEach((p, i) => {
    if (!p.rebal) return;
    const cx = left + slot * i + slot / 2;
    // 점선은 그 달 숫자 라벨이나 점 바로 위에서 멈춤 → 숫자를 가리지 않게
    const stopY = labelTop[p.m] !== undefined ? labelTop[p.m] - 4 : top + h;
    const line = add("line", {
      x1: cx, x2: cx, y1: top - 4, y2: Math.max(stopY, top), stroke: "#3B6D11",
      "stroke-width": 1.5, "stroke-dasharray": "4 3",
    });
    const tip = document.createElementNS(NS, "title");
    tip.textContent = `${monthLabel(p.m)} 리밸런싱`;
    line.appendChild(tip);
    add("text", {
      x: cx, y: top - 8, "text-anchor": "middle", class: "chart-label",
      style: "fill:#3B6D11;font-weight:600",
    }, "리밸런싱");
  });

  // 줄 이름 (PDF): 주식 비중 / 원칙
  const ratioY = top + h + 36, signalY = top + h + 60;
  const outOfBand = r => r < BAND_MIN || r > BAND_MAX;
  if (showSignals) {
    add("text", { x: left - 8, y: ratioY, "text-anchor": "end", class: "chart-label" }, "주식");
    add("text", { x: left - 8, y: signalY + 4, "text-anchor": "end", class: "chart-label" }, "원칙");
  }

  const linePts = [];
  pts.forEach((p, i) => {
    const cx = left + slot * i + slot / 2;
    const [, mo] = p.m.split("-");
    add("text", { x: cx, y: top + h + 16, "text-anchor": "middle", class: "chart-label" }, `${Number(mo)}월`);
    if (showSignals) {
      // 주식 비중: 범위(55~65%) 밖은 주황색 굵게 → 흑백 인쇄에서도 굵기로 구분
      if (p.total !== null) {
        const off = outOfBand(p.ratio);
        add("text", {
          x: cx, y: ratioY, "text-anchor": "middle", class: "chart-label",
          style: off ? "fill:#BA7517;font-weight:700" : "",
        }, `${Math.round(p.ratio)}%`);
      }
      const s = SIGNAL_MARK[p.signal] || SIGNAL_MARK[""];
      const sy = signalY;
      const dot = add("circle", {
        cx, cy: sy, r: 9, fill: s.fill,
        stroke: p.signal ? "none" : "#B4B2A9", "stroke-width": 1.5,
      });
      const tip = document.createElementNS(NS, "title");
      tip.textContent = `${monthLabel(p.m)} · 원칙: ${s.label}`;
      dot.appendChild(tip);
      if (s.mark) {
        add("text", {
          x: cx, y: sy + 4, "text-anchor": "middle",
          "font-size": 12, "font-weight": 700, fill: "#fff", "font-family": "sans-serif",
        }, s.mark);
      }
    }
    if (p.total === null) return;
    const g = document.createElementNS(NS, "g");
    const r1 = document.createElementNS(NS, "rect");
    Object.entries({ x: cx - bw / 2, y: y(p.stock), width: bw, height: top + h - y(p.stock), fill: "#185FA5" })
      .forEach(([k, v]) => r1.setAttribute(k, v));
    const r2 = document.createElementNS(NS, "rect");
    Object.entries({ x: cx - bw / 2, y: y(p.total), width: bw, height: y(p.stock) - y(p.total), fill: "#85B7EB" })
      .forEach(([k, v]) => r2.setAttribute(k, v));
    g.appendChild(r1); g.appendChild(r2);
    svg.appendChild(g);
    linePts.push([cx, y(p.total), p]);
  });

  if (linePts.length > 1) {
    add("polyline", {
      points: linePts.map(([x, yy]) => `${x},${yy - 6}`).join(" "),
      fill: "none", stroke: "#0C447C", "stroke-width": showAxis ? 2 : 1.5,
    });
  }
  linePts.forEach(([x, yy, p], i) => {
    add("circle", { cx: x, cy: yy - 6, r: showAxis ? 3.5 : 2.5, fill: "#0C447C" });
    labelTop[p.m] = yy - 10;
    if (!showAxis) return;
    // 숫자 라벨이 선과 겹치지 않게: 라벨 양 끝 위치에서 선이 지나는 높이보다 위에 둠
    const label = fmtMan(p.total);
    const half = label.length * 3.3 + 3;          // 라벨 폭의 절반 (11px 글자 기준 어림값)
    const py = yy - 6;
    let lineTop = py;
    [linePts[i - 1], linePts[i + 1]].forEach(n => {
      if (!n) return;
      const ny = n[1] - 6;
      const dx = Math.abs(n[0] - x);
      lineTop = Math.min(lineTop, py + (ny - py) * Math.min(half / dx, 1));
    });
    const ly = Math.min(py - 8, lineTop - 5);
    add("text", { x, y: ly, "text-anchor": "middle", class: "chart-label" }, label);
    labelTop[p.m] = ly - 10;   // 글자 높이만큼 위
  });
  drawRebalMarks();

  // 마우스 안내: 막대만이 아니라 그 달 칸 세로 전체에 올려도 보이게 (맨 위에 투명한 칸)
  pts.forEach((p, i) => {
    if (p.total === null) return;
    const r = Math.round(p.ratio);
    const lines = [
      monthLabel(p.m),
      `총 ${fmt(p.total)}원`,
      `주식 ${fmt(p.stock)}원 (${r}%) · 현금 ${fmt(p.cash)}원 (${100 - r}%)`,
    ];
    if (outOfBand(p.ratio)) lines.push(`⚠ 범위 ${BAND_MIN}~${BAND_MAX}% 밖`);
    if (p.rebal) lines.push("리밸런싱한 달");
    const hit = add("rect", {
      x: left + slot * i, y: 0, width: slot, height: top + h, class: "hover-slot",
    });
    const tip = document.createElementNS(NS, "title");
    tip.textContent = lines.join("\n");
    hit.appendChild(tip);
  });

  if (linePts.length === 0) {
    add("text", { x: width / 2, y: top + h / 2, "text-anchor": "middle", class: "chart-label" }, "주식 평가금과 현금을 입력하면 이곳에 흐름이 쌓여요");
  }
  return svg;
}

function renderCharts() {
  const mini = document.getElementById("miniChart");
  mini.innerHTML = "";
  mini.appendChild(buildChart({ width: 900, height: 120, showAxis: false }));

  const pc = document.getElementById("printChart");
  pc.innerHTML = "";
  pc.appendChild(buildChart({ width: 900, height: 532, showAxis: true, showSignals: true }));
  document.getElementById("printChartRange").textContent =
    `(${monthLabel(shiftMonth(month, -11))} ~ ${monthLabel(month)})`;

  // 12개월 원칙 점검 요약 (지킨 달이 쌓이는 걸 숫자로)
  const count = { green: 0, yellow: 0, red: 0, "": 0 };
  chartPoints().forEach(p => { count[SIGNAL_MARK[p.signal] ? p.signal : ""]++; });
  document.getElementById("printPrincipleSummary").textContent =
    `최근 12개월 원칙 점검  ✓ 지킨 달 ${count.green} · △ 애매 ${count.yellow} · ✕ 어김 ${count.red} · ○ 기록 없음 ${count[""]}`;
}

/* =========================================================
   이벤트 연결
   ========================================================= */
function autoGrow(el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; }

document.addEventListener("input", ev => {
  const el = ev.target;
  if (!el.dataset || !el.dataset.bind) return;
  let v;
  if (el.type === "checkbox") v = el.checked;
  else if (el.type === "number" || el.type === "range") v = el.value === "" ? null : Number(el.value);
  else v = el.value;
  setPath(entry(), el.dataset.bind, v);
  if (el.tagName === "TEXTAREA") autoGrow(el);
  save();
  refresh();
  if (["current"].includes(el.dataset.bind)) renderReview();
});

// 체크박스는 브라우저에 따라 change만 오는 경우가 있어 한 번 더 연결
document.addEventListener("change", ev => {
  const el = ev.target;
  // 월말 지수를 다 적고 나면(칸을 벗어날 때) 고점보다 높을 경우 고점을 자동으로 올림
  if (el.dataset && el.dataset.bind === "current") {
    const e = entry();
    if (hasNumber(e.current) && hasNumber(e.peak) && Number(e.current) > Number(e.peak)) {
      e.peak = Number(e.current);
      document.querySelector('[data-bind="peak"]').value = e.peak;
      save(); refresh();
    }
  }
  if (el.type === "checkbox" && el.dataset.bind) {
    setPath(entry(), el.dataset.bind, el.checked);
    save(); refresh();
  }
});

document.querySelectorAll("[data-signal]").forEach(b => b.addEventListener("click", () => {
  const e = entry();
  e.principleSignal = e.principleSignal === b.dataset.signal ? "" : b.dataset.signal;
  save(); renderSignals(); refresh();
}));

document.querySelectorAll("[data-single]").forEach(group => {
  group.querySelectorAll("[data-value]").forEach(b => b.addEventListener("click", () => {
    const e = entry();
    const path = group.dataset.single;
    setPath(e, path, getPath(e, path) === b.dataset.value ? "" : b.dataset.value);
    save(); renderChoices();
  }));
});

document.querySelectorAll("[data-multi]").forEach(group => {
  group.querySelectorAll("[data-value]").forEach(b => b.addEventListener("click", () => {
    const e = entry();
    const arr = getPath(e, group.dataset.multi) || [];
    const i = arr.indexOf(b.dataset.value);
    if (i >= 0) arr.splice(i, 1); else arr.push(b.dataset.value);
    setPath(e, group.dataset.multi, arr);
    save(); renderChoices();
  }));
});

document.getElementById("addRegularBtn").addEventListener("click", addRegularTrade);
document.getElementById("addRebalanceBtn").addEventListener("click", addRebalanceTrade);

// 기준 지수 직접 입력 (리밸런싱 기록이 없을 때만 보임). 달이 바뀌어도 그대로 이어짐
document.getElementById("baseIndexInput").addEventListener("input", ev => {
  data.settings.baseIndex = ev.target.value === "" ? null : Number(ev.target.value);
  save(); renderPosition(); renderStages();
});

document.getElementById("editStagesBtn").addEventListener("click", () => {
  if (stageDraft) closeStageEditor(); else openStageEditor();
});
document.getElementById("regularAmount").addEventListener("input", ev => {
  data.settings.regularAmount = ev.target.value === "" ? null : Number(ev.target.value);
  const hint = document.getElementById("regularHint");
  hint.textContent = "한 번 정해 두면 매달 그대로 들어가요";
  hint.classList.remove("error");
  save();
});

// 기타 매수 · 매도: 원칙 밖 거래라 이유와 메모를 적게 함
document.querySelectorAll("[data-add-trade]").forEach(b => b.addEventListener("click", () => {
  entry().trades.push({ kind: b.dataset.addTrade, date: todayStr(), amount: "", reason: "", memo: "" });
  save(); renderTrades(); refresh();
}));

document.getElementById("monthPicker").addEventListener("change", ev => {
  if (!ev.target.value) return;
  month = ev.target.value;
  renderAll();
});

document.getElementById("editPrinciplesBtn").addEventListener("click", () => {
  editingPrinciples = !editingPrinciples;
  renderPrinciples();
});

// 메모장에 적는 대로 바로 저장 (빈 줄은 빼고)
document.getElementById("principleMemo").addEventListener("input", ev => {
  const memo = ev.target;
  data.principles = memo.value.split("\n").map(s => s.trim()).filter(Boolean);
  autoGrow(memo);
  save();
});

document.getElementById("exportBtn").addEventListener("click", exportData);
document.getElementById("importFile").addEventListener("change", ev => {
  const f = ev.target.files[0];
  if (f) importData(f);
  ev.target.value = "";
});

/* ---------- PDF 내보내기 ---------- */
let closedDetails = [];
window.addEventListener("beforeprint", () => {
  document.title = `투자일지_${month}`;            // PDF 파일 이름으로 쓰여요
  closedDetails = [...document.querySelectorAll("details:not([open])")];
  closedDetails.forEach(d => d.setAttribute("open", ""));
  document.querySelectorAll("textarea").forEach(autoGrow);
  markEmptyForPrint();
  buildPrintMirrors();
  renderCharts();
});

/* PDF에서 직접 적은 글이 잘리지 않게: 입력칸 바로 뒤에 같은 내용을 '일반 글자'로 복사해 두고
   인쇄할 때는 입력칸 대신 이 글자를 보여 줌 → 적은 만큼 줄이 바뀌고 칸이 늘어남 */
function buildPrintMirrors() {
  document.querySelectorAll('textarea, input[type="text"]').forEach(el => {
    const next = el.nextElementSibling;
    let mirror = next && next.classList.contains("print-mirror") ? next : null;
    const text = el.value.trim() && !el.classList.contains("hidden") && !el.closest(".no-print") ? el.value : "";
    if (!text) {
      if (mirror) mirror.remove();
      el.classList.remove("has-mirror");
      return;
    }
    if (!mirror) {
      mirror = document.createElement("div");
      mirror.className = "print-mirror";
      el.after(mirror);
    }
    mirror.classList.toggle("book-title", el.classList.contains("book-title"));
    mirror.textContent = text;
    el.classList.add("has-mirror");
  });
}

/* PDF에서는 비어 있는 항목(제목 포함)을 숨겨서 깔끔하게 */
function markEmptyForPrint() {
  document.querySelectorAll(".print-hide").forEach(el => el.classList.remove("print-hide"));
  const hide = el => el && el.classList.add("print-hide");
  // 뉴스: 내용 없는 줄
  document.querySelectorAll("#newsList .news").forEach(row => { if (!row.querySelector("input").value.trim()) hide(row); });
  // 체크하지 않은 토글 (임장, 바꾸고 싶은 원칙)
  document.querySelectorAll(".toggle").forEach(l => { if (!l.querySelector("input").checked) hide(l); });
  // 제목 바로 뒤 입력칸이 비어 있으면 제목도 숨기기
  document.querySelectorAll(".small-label").forEach(l => {
    const next = l.nextElementSibling;
    if (next && ["INPUT", "TEXTAREA"].includes(next.tagName) && !next.value.trim()) hide(l);
  });
  // 가져올 것 / 버릴 것 칸
  document.querySelectorAll(".keep-drop > div").forEach(d => { if (!d.querySelector("textarea").value.trim()) hide(d); });
  // 매매 메모
  document.querySelectorAll(".trade-memo").forEach(i => { if (!i.value.trim()) hide(i); });
}
window.addEventListener("afterprint", () => {
  closedDetails.forEach(d => d.removeAttribute("open"));
});
document.getElementById("printBtn").addEventListener("click", () => window.print());

/* ---------- 시작 ---------- */
renderAll();
